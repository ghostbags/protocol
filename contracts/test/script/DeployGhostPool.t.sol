// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {DeployGhostPool} from "../../script/DeployGhostPool.s.sol";
import {GhostPool} from "../../src/GhostPool.sol";
import {FixedPoolSettings} from "../../src/pool/FixedPoolSettings.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";

contract DeployGhostPoolTest is Test {
    uint256 private constant TESTNET_KEY = 0xB0B;

    DeployGhostPool private script;

    function setUp() public {
        vm.setEnv("TESTNET_DEPLOYER_KEY", vm.toString(bytes32(TESTNET_KEY)));
        vm.chainId(1952);
        script = new DeployGhostPool();
    }

    function test_DeploysThePoolOnTestnetWiredToTheDeployedContracts() public {
        address testToken = script.deployed("TestToken");
        deployCodeTo("TestToken.sol:TestToken", testToken);
        deployCodeTo("GhostPass.sol:GhostPass", script.deployed("GhostPass"));
        vm.etch(script.deployed("CommitteeVerifier"), hex"00");

        GhostPool pool = script.run();

        assertEq(address(pool.ghostPass()), script.deployed("GhostPass"));
        assertEq(address(pool.proofVerifier()), script.deployed("CommitteeVerifier"));
        FixedPoolSettings settings = FixedPoolSettings(address(pool.settings()));
        assertEq(settings.tokens().length, 1);
        assertEq(settings.assetOf(testToken), 1);
        assertEq(vm.getNonce(vm.addr(TESTNET_KEY)), 2);
    }

    function test_KeepsTheCapsAndFeesOfTheSpecOn() public {
        deployCodeTo("TestToken.sol:TestToken", script.deployed("TestToken"));
        deployCodeTo("GhostPass.sol:GhostPass", script.deployed("GhostPass"));
        vm.etch(script.deployed("CommitteeVerifier"), hex"00");

        FixedPoolSettings settings = FixedPoolSettings(address(script.run().settings()));

        assertEq(settings.minShield(), 100_000);
        assertEq(settings.maxShield(), 100_000_000);
        assertEq(settings.poolCap(), 5_000_000_000);
        assertEq(settings.protocolFeeBps(), 10);
        assertFalse(settings.shieldsPaused());
    }

    function test_UsesTheScreenerKeyOfTheChainConfigAndA24HourRefundDelay() public {
        deployCodeTo("TestToken.sol:TestToken", script.deployed("TestToken"));
        deployCodeTo("GhostPass.sol:GhostPass", script.deployed("GhostPass"));
        vm.etch(script.deployed("CommitteeVerifier"), hex"00");
        string memory config = vm.readFile("config/screener/1952.json");

        FixedPoolSettings settings = FixedPoolSettings(address(script.run().settings()));

        assertEq(settings.screenerKeyHash(), vm.parseJsonBytes32(config, ".keyHash"));
        assertEq(settings.screenerKeyHash(), keccak256(vm.parseJsonBytes(config, ".publicKey")));
        assertEq(settings.refundDelay(), 24 hours);
        assertEq(settings.protocolFeeRecipient(), vm.addr(TESTNET_KEY));
    }

    function test_RefusesAScreenerConfigOfAnotherChain() public {
        vm.chainId(31337);
        vm.expectRevert(DeployGhostPool.ScreenerConfigMismatch.selector);
        script.screenerKeyHashOf("config/screener/1952.json");
    }

    function test_ApprovesUsdgAndUsdt0OnMainnet() public {
        vm.chainId(196);

        address[] memory tokens = script.approvedTokens();

        assertEq(tokens.length, 2);
        assertEq(tokens[0], 0x4ae46a509F6b1D9056937BA4500cb143933D2dc8);
        assertEq(tokens[1], 0x779Ded0c9e1022225f8E0630b35a9b54bE713736);
    }

    function test_RefusesATokenWithOtherDecimals() public {
        address testToken = script.deployed("TestToken");
        vm.etch(testToken, address(new ShieldTestToken(18, ShieldTestToken.Behavior.Standard)).code);

        vm.expectRevert(abi.encodeWithSelector(DeployGhostPool.TokenDecimalsMismatch.selector, testToken, 18));
        script.run();
    }
}
