// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {AdminAction, GhostAdmin} from "../../src/GhostAdmin.sol";
import {PoolSettings, ScreeningSettings} from "../../src/pool/PoolSettings.sol";
import {AdminActionVector} from "../utils/AdminActionVectors.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";
import {GhostAdminTestBase} from "./GhostAdminTestBase.sol";

contract GhostAdminTest is GhostAdminTestBase {
    event PauseChanged(bool paused, uint256 nonce);
    event ActionScheduled(bytes32 indexed actionId, AdminAction action, bytes data, uint256 nonce, uint256 readyAt);
    event ActionCancelled(bytes32 indexed actionId, uint256 nonce);
    event ActionExecuted(bytes32 indexed actionId, AdminAction action, bytes data);

    function test_TheVectorsAreForThisGhostAdminOnTheLocalChain() public view {
        assertEq(vectors.length, 9);
        for (uint256 i = 0; i < vectors.length; i++) {
            assertEq(vectors[i].chainId, block.chainid, vectors[i].name);
            assertEq(vectors[i].admin, ADMIN, vectors[i].name);
            assertEq(
                admin.actionDigest(actionOf(vectors[i]), vectors[i].data, vectors[i].nonce),
                vectors[i].digest,
                vectors[i].name
            );
        }
    }

    function test_ServesThePoolSettingsOfTheDeploy() public view {
        PoolSettings memory settings = admin.poolSettings(TOKEN_1);

        assertFalse(settings.shieldsPaused);
        assertEq(settings.asset, 1);
        assertEq(settings.protocolFeeBps, PROTOCOL_FEE_BPS);
        assertEq(settings.minShield, MIN_SHIELD);
        assertEq(settings.maxShield, MAX_SHIELD);
        assertEq(settings.poolCap, POOL_CAP);
        assertEq(admin.poolSettings(TOKEN_2).asset, 0);
        assertEq(admin.tokens().length, 1);
        assertEq(admin.adminPublicKey(), vectors[0].publicKey);
        assertEq(admin.TIMELOCK(), 48 hours);
    }

    function test_ServesTheCommitteeAndScreenerKeysOfTheDeploy() public view {
        assertEq(admin.committeeKeyHash(1), keccak256("node 1"));
        assertEq(admin.committeeKeyHash(3), keccak256("node 3"));
        assertEq(admin.screenerKeyHash(), keccak256("screener"));
    }

    function test_ServesTheScreeningSettingsOfTheDeploy() public view {
        ScreeningSettings memory screening = admin.screeningSettings();

        assertEq(screening.screenerKeyHash, keccak256("screener"));
        assertEq(screening.refundDelay, REFUND_DELAY);
        assertEq(screening.protocolFeeRecipient, PROTOCOL_FEE_RECIPIENT);
    }

    function test_APauseStopsNewShieldsAtOnce() public {
        AdminActionVector memory pause = signed(PAUSE);

        vm.expectEmit(ADMIN);
        emit PauseChanged(true, pause.nonce);
        admin.pause(pause.nonce, pause.signature);

        assertTrue(admin.shieldsPaused());
        assertTrue(admin.poolSettings(TOKEN_1).shieldsPaused);
    }

    function test_AnUnpauseTakesEffectAtOnce() public {
        admin.pause(signed(PAUSE).nonce, signed(PAUSE).signature);
        AdminActionVector memory unpause = signed(UNPAUSE);

        vm.expectEmit(ADMIN);
        emit PauseChanged(false, unpause.nonce);
        admin.unpause(unpause.nonce, unpause.signature);

        assertFalse(admin.poolSettings(TOKEN_1).shieldsPaused);
    }

    function test_AChangeRunsOnlyAfter48Hours() public {
        AdminActionVector memory limits = signed(SET_LIMITS);
        uint256 readyTime = block.timestamp + 48 hours;

        vm.expectEmit(ADMIN);
        emit ActionScheduled(limits.digest, AdminAction.SetLimits, limits.data, limits.nonce, readyTime);
        bytes32 actionId = scheduleVector(SET_LIMITS);
        assertEq(actionId, limits.digest);
        assertEq(admin.readyAt(actionId), readyTime);
        assertEq(admin.minShield(), MIN_SHIELD);

        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.ActionNotReady.selector, actionId, readyTime));
        executeVector(SET_LIMITS);
        vm.warp(readyTime - 1);
        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.ActionNotReady.selector, actionId, readyTime));
        executeVector(SET_LIMITS);
        assertEq(admin.poolSettings(TOKEN_1).minShield, MIN_SHIELD);

        vm.warp(readyTime);
        vm.expectEmit(ADMIN);
        emit ActionExecuted(actionId, AdminAction.SetLimits, limits.data);
        vm.prank(makeAddr("anyone"));
        executeVector(SET_LIMITS);

        PoolSettings memory settings = admin.poolSettings(TOKEN_1);
        assertEq(settings.minShield, 200_000);
        assertEq(settings.maxShield, 50_000_000);
        assertEq(settings.poolCap, 1_000_000_000);
        assertEq(admin.readyAt(actionId), 0);
    }

    function test_AnActionRunsOnlyOnce() public {
        scheduleAndExecute(SET_PROTOCOL_FEE);
        bytes32 actionId = signed(SET_PROTOCOL_FEE).digest;

        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.ActionNotScheduled.selector, actionId));
        executeVector(SET_PROTOCOL_FEE);
        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.NonceAlreadyUsed.selector, signed(SET_PROTOCOL_FEE).nonce));
        scheduleVector(SET_PROTOCOL_FEE);
    }

    function test_ChangesTheProtocolFeeAfterTheTimelock() public {
        scheduleAndExecute(SET_PROTOCOL_FEE);

        assertEq(admin.poolSettings(TOKEN_1).protocolFeeBps, 20);
    }

    function test_AddsATokenWithTheNextAssetNumberAfterTheTimelock() public {
        scheduleVector(APPROVE_TOKEN_2);
        assertEq(admin.poolSettings(TOKEN_2).asset, 0);
        vm.warp(block.timestamp + TIMELOCK);
        executeVector(APPROVE_TOKEN_2);

        assertEq(admin.poolSettings(TOKEN_2).asset, 2);
        assertEq(admin.tokens().length, 2);
        assertEq(admin.tokens()[1], TOKEN_2);
    }

    function test_AnApprovalOfATokenThatDoesNotHave6DecimalsRevertsWhenItRuns() public {
        scheduleVector(APPROVE_TOKEN_2);
        vm.etch(TOKEN_2, address(new ShieldTestToken(18, ShieldTestToken.Behavior.Standard)).code);
        vm.warp(block.timestamp + TIMELOCK);

        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.InvalidTokenDecimals.selector, TOKEN_2));
        executeVector(APPROVE_TOKEN_2);
        assertEq(admin.poolSettings(TOKEN_2).asset, 0);
    }

    function test_AnApprovalOfATokenWithNoDecimalsRevertsWhenItRuns() public {
        scheduleVector(APPROVE_TOKEN_2);
        vm.etch(TOKEN_2, hex"00");
        vm.warp(block.timestamp + TIMELOCK);

        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.InvalidTokenDecimals.selector, TOKEN_2));
        executeVector(APPROVE_TOKEN_2);
    }

    function test_RemovesATokenAfterTheTimelockAndKeepsItsAssetNumber() public {
        scheduleAndExecute(REMOVE_TOKEN_1);

        assertEq(admin.poolSettings(TOKEN_1).asset, 0);
        assertFalse(admin.isApproved(TOKEN_1));
        assertEq(admin.assetOf(TOKEN_1), 1);
        assertEq(admin.tokens()[0], TOKEN_1);
    }

    function test_ChangesTheCommitteeKeysAfterTheTimelock() public {
        bytes32[3] memory next = abi.decode(signed(SET_COMMITTEE_KEYS).data, (bytes32[3]));
        scheduleVector(SET_COMMITTEE_KEYS);
        assertEq(admin.committeeKeyHash(1), keccak256("node 1"));
        vm.warp(block.timestamp + TIMELOCK);
        executeVector(SET_COMMITTEE_KEYS);

        for (uint8 node = 1; node <= 3; node++) {
            assertEq(admin.committeeKeyHash(node), next[node - 1]);
        }
    }

    function test_ChangesTheScreenerKeyAfterTheTimelock() public {
        scheduleVector(SET_SCREENER_KEY);
        assertEq(admin.screenerKeyHash(), keccak256("screener"));
        vm.warp(block.timestamp + TIMELOCK);
        executeVector(SET_SCREENER_KEY);

        assertEq(admin.screenerKeyHash(), abi.decode(signed(SET_SCREENER_KEY).data, (bytes32)));
    }

    function test_ACancelStopsAScheduledChangeAtOnce() public {
        bytes32 actionId = scheduleVector(SET_LIMITS);
        AdminActionVector memory cancel = signed(CANCEL_LIMITS);
        assertEq(abi.decode(cancel.data, (bytes32)), actionId);

        vm.expectEmit(ADMIN);
        emit ActionCancelled(actionId, cancel.nonce);
        admin.cancel(actionId, cancel.nonce, cancel.signature);

        vm.warp(block.timestamp + TIMELOCK);
        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.ActionNotScheduled.selector, actionId));
        executeVector(SET_LIMITS);
        assertEq(admin.minShield(), MIN_SHIELD);
    }

    function test_ACancelOfAnActionThatIsNotScheduledReverts() public {
        AdminActionVector memory cancel = signed(CANCEL_LIMITS);
        bytes32 actionId = abi.decode(cancel.data, (bytes32));

        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.ActionNotScheduled.selector, actionId));
        admin.cancel(actionId, cancel.nonce, cancel.signature);
    }

    function test_PauseUnpauseAndCancelCannotBeScheduled() public {
        AdminActionVector memory pause = signed(PAUSE);
        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.NotTimelocked.selector, AdminAction.Pause));
        admin.schedule(AdminAction.Pause, pause.data, pause.nonce, pause.signature);
        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.NotTimelocked.selector, AdminAction.Unpause));
        admin.schedule(AdminAction.Unpause, "", 100, "");
        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.NotTimelocked.selector, AdminAction.Cancel));
        admin.schedule(AdminAction.Cancel, signed(CANCEL_LIMITS).data, 100, "");
    }

    function test_AChangedSignatureByteReverts() public {
        for (uint256 i = 0; i < vectors.length; i++) {
            if (i == CANCEL_LIMITS) scheduleVector(SET_LIMITS);
            AdminActionVector memory vector = signed(i);
            expectInvalidSignature(vector, flipped(vector.signature, 0));
            expectInvalidSignature(vector, flipped(vector.signature, vector.signature.length - 1));
        }
        assertFalse(admin.shieldsPaused());
        assertEq(admin.readyAt(signed(SET_PROTOCOL_FEE).digest), 0);
    }

    function test_AChangedActionOrNonceReverts() public {
        AdminActionVector memory pause = signed(PAUSE);
        AdminActionVector memory limits = signed(SET_LIMITS);

        vm.expectRevert(GhostAdmin.InvalidSignature.selector);
        admin.unpause(pause.nonce, pause.signature);
        vm.expectRevert(GhostAdmin.InvalidSignature.selector);
        admin.pause(pause.nonce + 100, pause.signature);
        vm.expectRevert(GhostAdmin.InvalidSignature.selector);
        admin.schedule(
            AdminAction.SetLimits,
            abi.encode(uint64(1), uint64(50_000_000), uint64(1_000_000_000)),
            limits.nonce,
            limits.signature
        );
        vm.expectRevert(GhostAdmin.InvalidSignature.selector);
        admin.schedule(AdminAction.SetProtocolFee, abi.encode(uint16(0)), limits.nonce, limits.signature);
    }

    function test_ASignatureForAnotherChainOrGhostAdminReverts() public {
        AdminActionVector memory pause = signed(PAUSE);

        vm.chainId(1952);
        vm.expectRevert(GhostAdmin.InvalidSignature.selector);
        admin.pause(pause.nonce, pause.signature);

        vm.chainId(31337);
        address other = makeAddr("other admin");
        deployCodeTo("GhostAdmin.sol:GhostAdmin", abi.encode(pause.publicKey, initialSettings()), other);
        vm.expectRevert(GhostAdmin.InvalidSignature.selector);
        GhostAdmin(other).pause(pause.nonce, pause.signature);
    }

    function test_ASignatureRunsOnlyOnce() public {
        AdminActionVector memory pause = signed(PAUSE);
        admin.pause(pause.nonce, pause.signature);
        admin.unpause(signed(UNPAUSE).nonce, signed(UNPAUSE).signature);

        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.NonceAlreadyUsed.selector, pause.nonce));
        admin.pause(pause.nonce, pause.signature);
        assertFalse(admin.shieldsPaused());
        assertTrue(admin.nonceUsed(pause.nonce));
    }

    function expectInvalidSignature(AdminActionVector memory vector, bytes memory signature) private {
        if (vector.code == uint8(AdminAction.Pause)) {
            vm.expectRevert(GhostAdmin.InvalidSignature.selector);
            admin.pause(vector.nonce, signature);
        } else if (vector.code == uint8(AdminAction.Unpause)) {
            vm.expectRevert(GhostAdmin.InvalidSignature.selector);
            admin.unpause(vector.nonce, signature);
        } else if (vector.code == uint8(AdminAction.Cancel)) {
            vm.expectRevert(GhostAdmin.InvalidSignature.selector);
            admin.cancel(abi.decode(vector.data, (bytes32)), vector.nonce, signature);
        } else {
            vm.expectRevert(GhostAdmin.InvalidSignature.selector);
            admin.schedule(actionOf(vector), vector.data, vector.nonce, signature);
        }
    }
}
