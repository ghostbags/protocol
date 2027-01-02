// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {FixedPoolSettings} from "../../src/pool/FixedPoolSettings.sol";
import {PoolSettings, ScreeningSettings} from "../../src/pool/PoolSettings.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";

contract FixedPoolSettingsTest is Test {
    uint64 private constant MIN_SHIELD = 100_000;
    uint64 private constant MAX_SHIELD = 100_000_000;
    uint64 private constant POOL_CAP = 5_000_000_000;
    uint16 private constant PROTOCOL_FEE_BPS = 10;
    bytes32 private constant SCREENER_KEY_HASH = keccak256("screener public key");
    uint32 private constant REFUND_DELAY = 24 hours;

    address[] private tokens;

    function setUp() public {
        tokens.push(address(new ShieldTestToken(6, ShieldTestToken.Behavior.Standard)));
        tokens.push(address(new ShieldTestToken(6, ShieldTestToken.Behavior.Standard)));
    }

    function test_GivesEachTokenItsAssetInListOrder() public {
        FixedPoolSettings settings = deploy(tokens, MIN_SHIELD, MAX_SHIELD, POOL_CAP, PROTOCOL_FEE_BPS);

        assertSettings(settings.poolSettings(tokens[0]), 1);
        assertSettings(settings.poolSettings(tokens[1]), 2);
        assertEq(settings.tokens(), tokens);
        assertEq(settings.assetOf(tokens[1]), 2);
    }

    function test_AnotherTokenHasNoAsset() public {
        FixedPoolSettings settings = deploy(tokens, MIN_SHIELD, MAX_SHIELD, POOL_CAP, PROTOCOL_FEE_BPS);

        assertEq(settings.poolSettings(makeAddr("other")).asset, 0);
        assertEq(settings.assetOf(makeAddr("other")), 0);
    }

    function test_KeepsThePauseOfTheDeploy() public {
        FixedPoolSettings settings =
            new FixedPoolSettings(tokens, MIN_SHIELD, MAX_SHIELD, POOL_CAP, PROTOCOL_FEE_BPS, true, screening());

        assertTrue(settings.poolSettings(tokens[0]).shieldsPaused);
        assertTrue(settings.poolSettings(makeAddr("other")).shieldsPaused);
    }

    function test_RefusesLimitsThatTurnACapOff() public {
        expectLimitsRevert(0, MAX_SHIELD, POOL_CAP);
        expectLimitsRevert(MAX_SHIELD + 1, MAX_SHIELD, POOL_CAP);
        expectLimitsRevert(MIN_SHIELD, POOL_CAP + 1, POOL_CAP);
    }

    function test_RefusesAProtocolFeeAboveTheMaximum() public {
        uint16 maxFee = deploy(tokens, MIN_SHIELD, MAX_SHIELD, POOL_CAP, 0).MAX_PROTOCOL_FEE_BPS();

        vm.expectRevert(abi.encodeWithSelector(FixedPoolSettings.ProtocolFeeTooHigh.selector, maxFee + 1, maxFee));
        deploy(tokens, MIN_SHIELD, MAX_SHIELD, POOL_CAP, maxFee + 1);
    }

    function test_RefusesABadTokenList() public {
        vm.expectRevert(FixedPoolSettings.NoTokens.selector);
        deploy(new address[](0), MIN_SHIELD, MAX_SHIELD, POOL_CAP, PROTOCOL_FEE_BPS);

        address[] memory list = new address[](2);
        list[0] = tokens[0];
        vm.expectRevert(abi.encodeWithSelector(FixedPoolSettings.InvalidToken.selector, address(0)));
        deploy(list, MIN_SHIELD, MAX_SHIELD, POOL_CAP, PROTOCOL_FEE_BPS);

        list[1] = tokens[0];
        vm.expectRevert(abi.encodeWithSelector(FixedPoolSettings.DuplicateToken.selector, tokens[0]));
        deploy(list, MIN_SHIELD, MAX_SHIELD, POOL_CAP, PROTOCOL_FEE_BPS);

        list[1] = makeAddr("no code");
        vm.expectRevert(abi.encodeWithSelector(FixedPoolSettings.InvalidToken.selector, list[1]));
        deploy(list, MIN_SHIELD, MAX_SHIELD, POOL_CAP, PROTOCOL_FEE_BPS);
    }

    function test_GivesTheScreenerKeyHashTheRefundDelayAndTheProtocolFeeRecipient() public {
        ScreeningSettings memory settings =
            deploy(tokens, MIN_SHIELD, MAX_SHIELD, POOL_CAP, PROTOCOL_FEE_BPS).screeningSettings();

        assertEq(settings.screenerKeyHash, SCREENER_KEY_HASH);
        assertEq(settings.refundDelay, 24 hours);
        assertEq(settings.protocolFeeRecipient, makeAddr("treasury"));
    }

    function test_RefusesAMissingScreenerKeyOrProtocolFeeRecipient() public {
        ScreeningSettings memory settings = screening();
        settings.screenerKeyHash = bytes32(0);
        vm.expectRevert(FixedPoolSettings.InvalidScreenerKeyHash.selector);
        deployScreening(settings);

        settings = screening();
        settings.protocolFeeRecipient = address(0);
        vm.expectRevert(FixedPoolSettings.InvalidProtocolFeeRecipient.selector);
        deployScreening(settings);
    }

    function test_RefusesARefundDelayOfZeroOrAbove24Hours() public {
        ScreeningSettings memory settings = screening();
        settings.refundDelay = 0;
        vm.expectRevert(abi.encodeWithSelector(FixedPoolSettings.InvalidRefundDelay.selector, 0, 24 hours));
        deployScreening(settings);

        settings.refundDelay = 24 hours + 1;
        vm.expectRevert(abi.encodeWithSelector(FixedPoolSettings.InvalidRefundDelay.selector, 24 hours + 1, 24 hours));
        deployScreening(settings);

        settings.refundDelay = 1;
        assertEq(deployScreening(settings).screeningSettings().refundDelay, 1);
    }

    function deploy(address[] memory list, uint64 minShield, uint64 maxShield, uint64 poolCap, uint16 protocolFeeBps)
        private
        returns (FixedPoolSettings)
    {
        return new FixedPoolSettings(list, minShield, maxShield, poolCap, protocolFeeBps, false, screening());
    }

    function screening() private returns (ScreeningSettings memory) {
        return ScreeningSettings({
            screenerKeyHash: SCREENER_KEY_HASH, refundDelay: REFUND_DELAY, protocolFeeRecipient: makeAddr("treasury")
        });
    }

    function deployScreening(ScreeningSettings memory settings) private returns (FixedPoolSettings) {
        return new FixedPoolSettings(tokens, MIN_SHIELD, MAX_SHIELD, POOL_CAP, PROTOCOL_FEE_BPS, false, settings);
    }

    function expectLimitsRevert(uint64 minShield, uint64 maxShield, uint64 poolCap) private {
        vm.expectRevert(abi.encodeWithSelector(FixedPoolSettings.InvalidLimits.selector, minShield, maxShield, poolCap));
        deploy(tokens, minShield, maxShield, poolCap, PROTOCOL_FEE_BPS);
    }

    function assertSettings(PoolSettings memory settings, uint32 asset) private pure {
        assertFalse(settings.shieldsPaused);
        assertEq(settings.asset, asset);
        assertEq(settings.protocolFeeBps, PROTOCOL_FEE_BPS);
        assertEq(settings.minShield, MIN_SHIELD);
        assertEq(settings.maxShield, MAX_SHIELD);
        assertEq(settings.poolCap, POOL_CAP);
    }
}
