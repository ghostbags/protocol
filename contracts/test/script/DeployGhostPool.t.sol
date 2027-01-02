// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {DeployGhostPool} from "../../script/DeployGhostPool.s.sol";
import {GhostPool} from "../../src/GhostPool.sol";

contract DeployGhostPoolTest is Test {
    uint256 private constant TESTNET_KEY = 0xB0B;

    DeployGhostPool private script;

    function setUp() public {
        vm.setEnv("TESTNET_DEPLOYER_KEY", vm.toString(bytes32(TESTNET_KEY)));
        vm.chainId(1952);
        script = new DeployGhostPool();
    }

    function test_DeploysThePoolOnTestnetWiredToTheDeployedContracts() public {
        vm.etch(script.deployed("GhostAdmin"), hex"00");
        vm.etch(script.deployed("GhostPass"), hex"00");
        vm.etch(script.deployed("CommitteeVerifier"), hex"00");

        GhostPool pool = script.run();

        assertEq(address(pool.settings()), script.deployed("GhostAdmin"));
        assertEq(address(pool.ghostPass()), script.deployed("GhostPass"));
        assertEq(address(pool.proofVerifier()), script.deployed("CommitteeVerifier"));
        assertEq(vm.getNonce(vm.addr(TESTNET_KEY)), 1);
    }
}
