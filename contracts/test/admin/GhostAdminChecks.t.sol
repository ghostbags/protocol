// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {AdminAction, AdminSettings, GhostAdmin} from "../../src/GhostAdmin.sol";
import {GhostAdminTestBase} from "./GhostAdminTestBase.sol";

contract GhostAdminChecksTest is GhostAdminTestBase {
    uint256 private constant UNUSED_NONCE = 1000;

    function test_TheDeployRefusesAnEmptyAdminKey() public {
        vm.expectRevert(GhostAdmin.InvalidAdminPublicKey.selector);
        new GhostAdmin(bytes32(0), initialSettings());
    }

    function test_TheDeployRefusesABadTokenList() public {
        AdminSettings memory settings = initialSettings();
        settings.tokens = new address[](0);
        expectDeployRevert(settings, abi.encodeWithSelector(GhostAdmin.NoTokens.selector));

        settings.tokens = new address[](2);
        settings.tokens[0] = TOKEN_1;
        settings.tokens[1] = TOKEN_1;
        expectDeployRevert(settings, abi.encodeWithSelector(GhostAdmin.DuplicateToken.selector, TOKEN_1));

        settings.tokens[1] = makeAddr("no code");
        expectDeployRevert(settings, abi.encodeWithSelector(GhostAdmin.InvalidToken.selector, settings.tokens[1]));
    }

    function test_TheDeployGivesAssetNumbersInListOrder() public {
        AdminSettings memory settings = initialSettings();
        settings.tokens = new address[](2);
        settings.tokens[0] = TOKEN_2;
        settings.tokens[1] = TOKEN_1;
        GhostAdmin deployed = new GhostAdmin(keccak256("key"), settings);

        assertEq(deployed.poolSettings(TOKEN_2).asset, 1);
        assertEq(deployed.poolSettings(TOKEN_1).asset, 2);
    }

    function test_TheDeployKeepsTheCapsOn() public {
        AdminSettings memory settings = initialSettings();
        settings.minShield = 0;
        expectDeployRevert(settings, abi.encodeWithSelector(GhostAdmin.InvalidLimits.selector, 0, MAX_SHIELD, POOL_CAP));
        settings.minShield = MAX_SHIELD + 1;
        expectDeployRevert(
            settings, abi.encodeWithSelector(GhostAdmin.InvalidLimits.selector, MAX_SHIELD + 1, MAX_SHIELD, POOL_CAP)
        );
        settings.minShield = MIN_SHIELD;
        settings.poolCap = MAX_SHIELD - 1;
        expectDeployRevert(
            settings, abi.encodeWithSelector(GhostAdmin.InvalidLimits.selector, MIN_SHIELD, MAX_SHIELD, MAX_SHIELD - 1)
        );
    }

    function test_TheDeployRefusesAProtocolFeeAbove100BasisPoints() public {
        AdminSettings memory settings = initialSettings();
        settings.protocolFeeBps = 101;
        expectDeployRevert(settings, abi.encodeWithSelector(GhostAdmin.ProtocolFeeTooHigh.selector, 101, 100));
    }

    function test_TheDeployRefusesAnEmptyOrRepeatedKeyHash() public {
        AdminSettings memory settings = initialSettings();
        settings.committeeKeyHashes[1] = bytes32(0);
        expectDeployRevert(settings, abi.encodeWithSelector(GhostAdmin.InvalidKeyHash.selector, 2));
        settings.committeeKeyHashes[1] = settings.committeeKeyHashes[0];
        expectDeployRevert(settings, abi.encodeWithSelector(GhostAdmin.DuplicateKeyHash.selector, 2));

        settings = initialSettings();
        settings.screenerKeyHash = bytes32(0);
        expectDeployRevert(settings, abi.encodeWithSelector(GhostAdmin.InvalidScreenerKeyHash.selector));
    }

    function test_TheDeployRefusesARefundDelayOf0OrAbove24Hours() public {
        AdminSettings memory settings = initialSettings();
        settings.refundDelay = 0;
        expectDeployRevert(settings, abi.encodeWithSelector(GhostAdmin.InvalidRefundDelay.selector, 0, 24 hours));
        settings.refundDelay = 24 hours + 1;
        expectDeployRevert(
            settings, abi.encodeWithSelector(GhostAdmin.InvalidRefundDelay.selector, 24 hours + 1, 24 hours)
        );
    }

    function test_TheDeployRefusesAZeroProtocolFeeRecipient() public {
        AdminSettings memory settings = initialSettings();
        settings.protocolFeeRecipient = address(0);
        expectDeployRevert(settings, abi.encodeWithSelector(GhostAdmin.InvalidProtocolFeeRecipient.selector));
    }

    function test_ScheduleRefusesLimitsThatTurnACapOff() public {
        expectScheduleRevert(
            AdminAction.SetLimits,
            abi.encode(uint64(0), MAX_SHIELD, POOL_CAP),
            abi.encodeWithSelector(GhostAdmin.InvalidLimits.selector, 0, MAX_SHIELD, POOL_CAP)
        );
        expectScheduleRevert(
            AdminAction.SetLimits,
            abi.encode(MIN_SHIELD, POOL_CAP + 1, POOL_CAP),
            abi.encodeWithSelector(GhostAdmin.InvalidLimits.selector, MIN_SHIELD, POOL_CAP + 1, POOL_CAP)
        );
    }

    function test_ScheduleRefusesAPerShieldCapAbove10000UnitsOrAPoolCapAbove1000000Units() public {
        uint64 maxShieldCeiling = 10_000e6;
        uint64 poolCapCeiling = 1_000_000e6;
        expectScheduleRevert(
            AdminAction.SetLimits,
            abi.encode(MIN_SHIELD, maxShieldCeiling + 1, poolCapCeiling),
            abi.encodeWithSelector(GhostAdmin.InvalidLimits.selector, MIN_SHIELD, maxShieldCeiling + 1, poolCapCeiling)
        );
        expectScheduleRevert(
            AdminAction.SetLimits,
            abi.encode(MIN_SHIELD, MAX_SHIELD, poolCapCeiling + 1),
            abi.encodeWithSelector(GhostAdmin.InvalidLimits.selector, MIN_SHIELD, MAX_SHIELD, poolCapCeiling + 1)
        );
        expectScheduleRevert(
            AdminAction.SetLimits,
            abi.encode(MIN_SHIELD, maxShieldCeiling, poolCapCeiling),
            abi.encodeWithSelector(GhostAdmin.InvalidSignature.selector)
        );
    }

    function test_TheDeployRefusesCapsAboveTheCeilings() public {
        AdminSettings memory settings = initialSettings();
        settings.poolCap = type(uint64).max;
        settings.maxShield = type(uint64).max;
        expectDeployRevert(
            settings,
            abi.encodeWithSelector(GhostAdmin.InvalidLimits.selector, MIN_SHIELD, type(uint64).max, type(uint64).max)
        );
    }

    function test_ScheduleRefusesAProtocolFeeAbove100BasisPoints() public {
        expectScheduleRevert(
            AdminAction.SetProtocolFee,
            abi.encode(uint16(101)),
            abi.encodeWithSelector(GhostAdmin.ProtocolFeeTooHigh.selector, 101, 100)
        );
    }

    function test_ScheduleRefusesATokenWithNoCodeOrTheRemovalOfAnUnlistedToken() public {
        address nothing = makeAddr("no code");
        expectScheduleRevert(
            AdminAction.SetToken,
            abi.encode(nothing, true),
            abi.encodeWithSelector(GhostAdmin.InvalidToken.selector, nothing)
        );
        expectScheduleRevert(
            AdminAction.SetToken,
            abi.encode(TOKEN_2, false),
            abi.encodeWithSelector(GhostAdmin.InvalidToken.selector, TOKEN_2)
        );
    }

    function test_ScheduleRefusesAnEmptyOrRepeatedKeyHash() public {
        bytes32[3] memory keyHashes = [keccak256("a"), keccak256("b"), keccak256("a")];
        expectScheduleRevert(
            AdminAction.SetCommitteeKeys,
            abi.encode(keyHashes),
            abi.encodeWithSelector(GhostAdmin.DuplicateKeyHash.selector, 3)
        );
        keyHashes[0] = bytes32(0);
        expectScheduleRevert(
            AdminAction.SetCommitteeKeys,
            abi.encode(keyHashes),
            abi.encodeWithSelector(GhostAdmin.InvalidKeyHash.selector, 1)
        );
        expectScheduleRevert(
            AdminAction.SetScreenerKey,
            abi.encode(bytes32(0)),
            abi.encodeWithSelector(GhostAdmin.InvalidScreenerKeyHash.selector)
        );
    }

    function test_ScheduleRefusesDataThatIsNotTheActionParameters() public {
        vm.expectRevert();
        admin.schedule(AdminAction.SetLimits, hex"01", UNUSED_NONCE, "");
    }

    function test_CommitteeKeyHashRejectsANodeOutsideOneToThree() public {
        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.UnknownNode.selector, 0));
        admin.committeeKeyHash(0);
        vm.expectRevert(abi.encodeWithSelector(GhostAdmin.UnknownNode.selector, 4));
        admin.committeeKeyHash(4);
    }

    function test_AnUnsignedCallOfAnyActionReverts() public {
        vm.expectRevert(GhostAdmin.InvalidSignature.selector);
        admin.pause(UNUSED_NONCE, "");
        vm.expectRevert(GhostAdmin.InvalidSignature.selector);
        admin.unpause(UNUSED_NONCE, "");
        vm.expectRevert(GhostAdmin.InvalidSignature.selector);
        admin.schedule(AdminAction.SetProtocolFee, abi.encode(uint16(0)), UNUSED_NONCE, new bytes(7856));
        bytes32 actionId = scheduleVector(SET_LIMITS);
        vm.expectRevert(GhostAdmin.InvalidSignature.selector);
        admin.cancel(actionId, UNUSED_NONCE, new bytes(7856));
    }

    function expectDeployRevert(AdminSettings memory settings, bytes memory reason) private {
        vm.expectRevert(reason);
        new GhostAdmin(keccak256("key"), settings);
    }

    function expectScheduleRevert(AdminAction action, bytes memory data, bytes memory reason) private {
        vm.expectRevert(reason);
        admin.schedule(action, data, UNUSED_NONCE, "");
    }
}
