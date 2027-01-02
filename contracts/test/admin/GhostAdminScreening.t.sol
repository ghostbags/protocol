// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {GhostAdmin} from "../../src/GhostAdmin.sol";
import {GhostPass} from "../../src/GhostPass.sol";
import {GhostPool} from "../../src/GhostPool.sol";
import {IProofVerifier} from "../../src/IProofVerifier.sol";
import {Screening} from "../../src/pool/Screening.sol";
import {ShieldQueue} from "../../src/pool/ShieldQueue.sol";
import {AdminActionVectors} from "../utils/AdminActionVectors.sol";
import {PrecompileStubs} from "../utils/PrecompileStub.sol";
import {ScreeningBatchVector, ScreeningBatchVectors} from "../utils/ScreeningBatchVectors.sol";
import {ShieldNoteVector, ShieldNoteVectors} from "../utils/ShieldNoteVectors.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";
import {GhostAdminTestBase} from "./GhostAdminTestBase.sol";

contract GhostAdminScreeningTest is GhostAdminTestBase {
    uint256 private constant FUNDS = 1_000_000_000;
    uint256 private constant APPROVE_1_AND_2 = 0;
    uint256 private constant APPROVE_1 = 1;
    uint256 private constant REJECT_1_AND_2 = 3;

    GhostPool private pool;
    ShieldNoteVector private note;
    ScreeningBatchVector[] private batches;
    address private depositor = makeAddr("depositor");

    function setUp() public override {
        super.setUp();
        ScreeningBatchVector[] memory read = ScreeningBatchVectors.read();
        for (uint256 i = 0; i < read.length; i++) {
            batches.push(read[i]);
        }
        PrecompileStubs.install(ScreeningBatchVectors.asPrecompileVectors(read));
        AdminActionVectors.installStub(AdminActionVectors.read());
        deployCodeTo(
            "GhostPool.sol:GhostPool",
            abi.encode(admin, GhostPass(makeAddr("ghost pass")), IProofVerifier(makeAddr("verifier"))),
            read[0].pool
        );
        pool = GhostPool(read[0].pool);
        note = ShieldNoteVectors.read()[0];
        ShieldTestToken(TOKEN_1).mint(depositor, FUNDS);
        vm.prank(depositor);
        ShieldTestToken(TOKEN_1).approve(address(pool), type(uint256).max);
    }

    function test_ThePoolReadsItsScreeningSettingsFromGhostAdmin() public {
        shield(MIN_SHIELD);
        uint256 availableAt = block.timestamp + REFUND_DELAY;

        vm.expectRevert(abi.encodeWithSelector(Screening.RefundNotAvailable.selector, 1, availableAt));
        refund(1);
        vm.expectRevert(abi.encodeWithSelector(Screening.WrongScreenerKey.selector, batches[APPROVE_1].keyHash));
        approve(APPROVE_1);
    }

    function test_ANewScreenerKeyWorksOnlyAfter48Hours() public {
        shield(MIN_SHIELD);
        bytes32 actionId = scheduleVector(SET_SCREENER_KEY);

        vm.warp(block.timestamp + TIMELOCK - 1);
        vm.expectRevert(abi.encodeWithSelector(Screening.WrongScreenerKey.selector, batches[APPROVE_1].keyHash));
        approve(APPROVE_1);
        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.ActionNotReady.selector, actionId, block.timestamp + 1));
        executeVector(SET_SCREENER_KEY);

        vm.warp(block.timestamp + 1);
        executeVector(SET_SCREENER_KEY);
        approve(APPROVE_1);

        assertEq(admin.screeningSettings().screenerKeyHash, batches[APPROVE_1].keyHash);
        assertStatus(1, ShieldQueue.ShieldStatus.Approved);
    }

    function test_AnApprovalWorksDuringAPauseAndPaysTheProtocolFee() public {
        useTestScreener();
        shield(MAX_SHIELD);
        shield(MIN_SHIELD);
        pause();

        approve(APPROVE_1_AND_2);

        assertStatus(1, ShieldQueue.ShieldStatus.Approved);
        assertStatus(2, ShieldQueue.ShieldStatus.Approved);
        uint256 protocolFees = (MAX_SHIELD + MIN_SHIELD) * PROTOCOL_FEE_BPS / 10_000;
        assertEq(ShieldTestToken(TOKEN_1).balanceOf(PROTOCOL_FEE_RECIPIENT), protocolFees);
        assertTrue(admin.shieldsPaused());
    }

    function test_ARejectAndARefundWorkDuringAPause() public {
        useTestScreener();
        shield(MAX_SHIELD);
        shield(MIN_SHIELD);
        pause();

        reject(REJECT_1_AND_2);
        refund(1);
        refund(2);

        assertStatus(1, ShieldQueue.ShieldStatus.Refunded);
        assertStatus(2, ShieldQueue.ShieldStatus.Refunded);
        assertEq(ShieldTestToken(TOKEN_1).balanceOf(depositor), FUNDS);
        assertEq(pool.totalValue(), 0);
    }

    function test_ARefundAfter24HoursWorksDuringAPause() public {
        shield(MAX_SHIELD);
        pause();

        vm.warp(block.timestamp + REFUND_DELAY);
        refund(1);

        assertStatus(1, ShieldQueue.ShieldStatus.Refunded);
        assertEq(ShieldTestToken(TOKEN_1).balanceOf(depositor), FUNDS);
    }

    function useTestScreener() private {
        scheduleAndExecute(SET_SCREENER_KEY);
    }

    function pause() private {
        admin.pause(signed(PAUSE).nonce, signed(PAUSE).signature);
    }

    function shield(uint256 amount) private {
        vm.prank(depositor);
        pool.shield(TOKEN_1, amount, note.hiddenOwner, 0, 0, note.memo);
    }

    function approve(uint256 vector) private {
        pool.approve(batches[vector].shieldIds, batches[vector].screenerSignature);
    }

    function reject(uint256 vector) private {
        pool.reject(batches[vector].shieldIds, batches[vector].screenerSignature);
    }

    function refund(uint256 shieldId) private {
        vm.prank(depositor);
        pool.refund(shieldId);
    }

    function assertStatus(uint256 shieldId, ShieldQueue.ShieldStatus status) private view {
        assertEq(uint8(pool.getShield(shieldId).status), uint8(status));
    }
}
