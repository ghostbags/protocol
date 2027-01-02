// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {CommitteeSignature, CommitteeVerifier} from "../../src/CommitteeVerifier.sol";
import {GhostPass} from "../../src/GhostPass.sol";
import {GhostPool} from "../../src/GhostPool.sol";
import {ShieldQueue} from "../../src/pool/ShieldQueue.sol";
import {AdminActionVector} from "../utils/AdminActionVectors.sol";
import {CommitteeSignatureVector, CommitteeSignatureVectors} from "../utils/CommitteeSignatureVectors.sol";
import {ShieldNoteVector, ShieldNoteVectors} from "../utils/ShieldNoteVectors.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";
import {GhostAdminTestBase} from "./GhostAdminTestBase.sol";

contract GhostAdminPoolTest is GhostAdminTestBase {
    uint256 private constant FUNDS = 1_000_000_000;

    GhostPool private pool;
    CommitteeVerifier private verifier;
    ShieldNoteVector private note;
    address private depositor = makeAddr("depositor");

    function setUp() public override {
        super.setUp();
        verifier = new CommitteeVerifier(admin);
        pool = new GhostPool(admin, GhostPass(makeAddr("ghost pass")), verifier);
        note = ShieldNoteVectors.read()[0];
        fund(TOKEN_1);
        fund(TOKEN_2);
    }

    function test_ThePoolAndTheVerifierTakeTheirSettingsFromGhostAdmin() public view {
        assertEq(address(pool.settings()), ADMIN);
        assertEq(address(verifier.committeeKeys()), ADMIN);
        assertEq(pool.quoteShield(TOKEN_1, MIN_SHIELD, 0).protocolFeeBps, PROTOCOL_FEE_BPS);
    }

    function test_APauseStopsNewShieldsAtOnceAndAnUnpauseLetsThemIn() public {
        shield(TOKEN_1, MIN_SHIELD);
        pause();

        vm.expectRevert(ShieldQueue.ShieldsPaused.selector);
        shield(TOKEN_1, MIN_SHIELD);
        vm.expectRevert(ShieldQueue.ShieldsPaused.selector);
        pool.quoteShield(TOKEN_1, MIN_SHIELD, 0);
        assertEq(uint8(pool.getShield(1).status), uint8(ShieldQueue.ShieldStatus.Queued));

        admin.unpause(signed(UNPAUSE).nonce, signed(UNPAUSE).signature);
        assertEq(shield(TOKEN_1, MIN_SHIELD), 2);
    }

    function test_APauseChangesNothingButNewShields() public {
        shield(TOKEN_1, MAX_SHIELD);
        ShieldQueue.Shield memory before = pool.getShield(1);

        pause();

        assertEq(abi.encode(pool.getShield(1)), abi.encode(before));
        assertEq(pool.totalValue(), MAX_SHIELD);
        assertEq(ShieldTestToken(TOKEN_1).balanceOf(address(pool)), MAX_SHIELD);
    }

    function test_NewLimitsReachThePoolOnlyAfter48Hours() public {
        scheduleVector(SET_LIMITS);
        shield(TOKEN_1, MIN_SHIELD);
        vm.warp(block.timestamp + TIMELOCK - 1);
        shield(TOKEN_1, MIN_SHIELD);

        vm.warp(block.timestamp + 1);
        executeVector(SET_LIMITS);

        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.ShieldTooSmall.selector, MIN_SHIELD, 200_000));
        shield(TOKEN_1, MIN_SHIELD);
        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.ShieldTooLarge.selector, 50_000_001, 50_000_000));
        shield(TOKEN_1, 50_000_001);
    }

    function test_ATokenChangeReachesThePoolOnlyAfter48Hours() public {
        scheduleVector(APPROVE_TOKEN_2);
        scheduleVector(REMOVE_TOKEN_1);
        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.TokenNotApproved.selector, TOKEN_2));
        shield(TOKEN_2, MIN_SHIELD);
        shield(TOKEN_1, MIN_SHIELD);

        vm.warp(block.timestamp + TIMELOCK);
        executeVector(APPROVE_TOKEN_2);
        executeVector(REMOVE_TOKEN_1);

        assertEq(pool.getShield(shield(TOKEN_2, MIN_SHIELD)).asset, 2);
        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.TokenNotApproved.selector, TOKEN_1));
        shield(TOKEN_1, MIN_SHIELD);
    }

    function test_TheVerifierUsesNewCommitteeKeysOnlyAfter48Hours() public {
        CommitteeSignatureVector[] memory committee = CommitteeSignatureVectors.read();
        CommitteeSignatureVectors.installStub(committee);
        bytes memory signatures = encode(committee[0], committee[1]);
        bytes32 digest = committee[0].message;

        scheduleVector(SET_COMMITTEE_KEYS);
        vm.warp(block.timestamp + TIMELOCK - 1);
        vm.expectRevert(abi.encodeWithSelector(CommitteeVerifier.WrongPublicKey.selector, 1));
        verifier.verify(digest, signatures);

        vm.warp(block.timestamp + 1);
        executeVector(SET_COMMITTEE_KEYS);
        verifier.verify(digest, signatures);
    }

    function test_NoAdminActionMovesUserFunds() public {
        shield(TOKEN_1, MAX_SHIELD);
        shield(TOKEN_1, MIN_SHIELD);
        bytes memory before = fundsSnapshot();

        pause();
        assertEq(fundsSnapshot(), before, "pause");
        admin.unpause(signed(UNPAUSE).nonce, signed(UNPAUSE).signature);
        assertEq(fundsSnapshot(), before, "unpause");
        scheduleVector(SET_LIMITS);
        AdminActionVector memory cancel = signed(CANCEL_LIMITS);
        admin.cancel(abi.decode(cancel.data, (bytes32)), cancel.nonce, cancel.signature);
        assertEq(fundsSnapshot(), before, "cancel");
        uint256[5] memory timelocked =
            [SET_PROTOCOL_FEE, APPROVE_TOKEN_2, REMOVE_TOKEN_1, SET_COMMITTEE_KEYS, SET_SCREENER_KEY];
        for (uint256 i = 0; i < timelocked.length; i++) {
            scheduleAndExecute(timelocked[i]);
            assertEq(fundsSnapshot(), before, signed(timelocked[i]).name);
        }
        assertEq(ShieldTestToken(TOKEN_1).allowance(address(pool), ADMIN), 0);
        assertEq(ShieldTestToken(TOKEN_1).balanceOf(ADMIN), 0);
    }

    function fundsSnapshot() private view returns (bytes memory) {
        return abi.encode(
            ShieldTestToken(TOKEN_1).balanceOf(address(pool)),
            ShieldTestToken(TOKEN_2).balanceOf(address(pool)),
            ShieldTestToken(TOKEN_1).balanceOf(depositor),
            pool.totalValue(),
            pool.shieldCount(),
            pool.getShield(1),
            pool.getShield(2)
        );
    }

    function pause() private {
        admin.pause(signed(PAUSE).nonce, signed(PAUSE).signature);
    }

    function fund(address token) private {
        ShieldTestToken(token).mint(depositor, FUNDS);
        vm.prank(depositor);
        ShieldTestToken(token).approve(address(pool), type(uint256).max);
    }

    function shield(address token, uint256 amount) private returns (uint256) {
        vm.prank(depositor);
        return pool.shield(token, amount, note.hiddenOwner, 0, 0, note.memo);
    }

    function encode(CommitteeSignatureVector memory first, CommitteeSignatureVector memory second)
        private
        pure
        returns (bytes memory)
    {
        CommitteeSignature[] memory entries = new CommitteeSignature[](2);
        entries[0] = CommitteeSignature(first.node, first.publicKey, first.signature);
        entries[1] = CommitteeSignature(second.node, second.publicKey, second.signature);
        return abi.encode(entries);
    }
}
