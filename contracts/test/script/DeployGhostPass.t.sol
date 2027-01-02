// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {DeployGhostPass} from "../../script/DeployGhostPass.s.sol";
import {GhostPass} from "../../src/GhostPass.sol";

contract DeployGhostPassTest is Test {
    uint256 private constant TESTNET_KEY = 0xB0B;

    function test_DeploysAnEmptyGhostPassWithTheTestnetKey() public {
        vm.setEnv("TESTNET_DEPLOYER_KEY", vm.toString(bytes32(TESTNET_KEY)));
        vm.chainId(1952);
        vm.recordLogs();

        GhostPass pass = new DeployGhostPass().run();

        assertGt(address(pass).code.length, 0);
        assertEq(pass.appCount(), 0);
        assertEq(vm.getNonce(vm.addr(TESTNET_KEY)), 1);
        assertEq(vm.getRecordedLogs().length, 0);
    }
}
