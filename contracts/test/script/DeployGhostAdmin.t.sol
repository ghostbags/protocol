// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {DeployGhostAdmin} from "../../script/DeployGhostAdmin.s.sol";
import {GhostAdmin} from "../../src/GhostAdmin.sol";
import {PoolSettings, ScreeningSettings} from "../../src/pool/PoolSettings.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";

contract DeployGhostAdminTest is Test {
    uint256 private constant TESTNET_KEY = 0xB0B;

    DeployGhostAdmin private script;

    function setUp() public {
        vm.setEnv("LOCAL_DEPLOYER_KEY", vm.toString(bytes32(uint256(0xA11CE))));
        vm.setEnv("TESTNET_DEPLOYER_KEY", vm.toString(bytes32(TESTNET_KEY)));
        vm.chainId(1952);
        script = new DeployGhostAdmin();
    }

    function test_DeploysTheTestnetAdminKeyAndTheCommitteeAndScreenerKeysOfTheConfigFiles() public {
        deployCodeTo("TestToken.sol:TestToken", script.deployed("TestToken"));

        GhostAdmin admin = script.run();

        string memory adminConfig = vm.readFile("config/admin/1952.json");
        string memory committeeConfig = vm.readFile("config/committee/1952.json");
        string memory screenerConfig = vm.readFile("config/screener/1952.json");
        assertEq(admin.adminPublicKey(), bytes32(vm.parseJsonBytes(adminConfig, ".publicKey")));
        for (uint8 node = 1; node <= 3; node++) {
            string memory path = string.concat(".nodes[", vm.toString(node - 1), "].keyHash");
            assertEq(admin.committeeKeyHash(node), vm.parseJsonBytes32(committeeConfig, path));
        }
        assertEq(admin.screenerKeyHash(), vm.parseJsonBytes32(screenerConfig, ".keyHash"));
        assertEq(admin.screenerKeyHash(), keccak256(vm.parseJsonBytes(screenerConfig, ".publicKey")));
        assertEq(vm.getNonce(vm.addr(TESTNET_KEY)), 1);
    }

    function test_GivesA24HourRefundDelayAndTheProtocolFeeToTheRecipientOfTheConfigFile() public {
        deployCodeTo("TestToken.sol:TestToken", script.deployed("TestToken"));

        ScreeningSettings memory screening = script.run().screeningSettings();

        assertEq(screening.refundDelay, 24 hours);
        assertEq(screening.protocolFeeRecipient, 0xd49B620418D774b15A6b7bA86c3802682e6fBDe2);
        assertTrue(screening.protocolFeeRecipient != vm.addr(TESTNET_KEY));
    }

    function test_RefusesAChainWithNoProtocolFeeRecipientConfig() public {
        vm.chainId(196);
        vm.expectRevert();
        script.protocolFeeRecipient();
    }

    function test_KeepsTheCapsAndFeesOfTheSpecOnWithTheTestTokenAsAsset1() public {
        address testToken = script.deployed("TestToken");
        deployCodeTo("TestToken.sol:TestToken", testToken);

        GhostAdmin admin = script.run();

        PoolSettings memory settings = admin.poolSettings(testToken);
        assertEq(settings.asset, 1);
        assertEq(settings.minShield, 100_000);
        assertEq(settings.maxShield, 100_000_000);
        assertEq(settings.poolCap, 5_000_000_000);
        assertEq(settings.protocolFeeBps, 10);
        assertFalse(settings.shieldsPaused);
        assertEq(admin.tokens().length, 1);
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

        vm.expectRevert(abi.encodeWithSelector(DeployGhostAdmin.TokenDecimalsMismatch.selector, testToken, 18));
        script.run();
    }

    function test_RevertsOnAChainWithNoConfig() public {
        vm.chainId(31337);
        vm.expectRevert();
        script.adminPublicKey();
    }
}
