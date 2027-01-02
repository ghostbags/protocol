// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {DeployGhostDirectory} from "../../script/DeployGhostDirectory.s.sol";
import {DeployScript} from "../../script/DeployScript.sol";
import {GhostDirectory} from "../../src/GhostDirectory.sol";

contract DeployGhostDirectoryTest is Test {
    uint256 private constant TESTNET_KEY = 0xB0B;

    function test_DeploysAnEmptyDirectoryWithTheTestnetKey() public {
        vm.setEnv("TESTNET_DEPLOYER_KEY", vm.toString(bytes32(TESTNET_KEY)));
        vm.chainId(1952);
        vm.recordLogs();

        GhostDirectory directory = new DeployGhostDirectory().run();

        assertGt(address(directory).code.length, 0);
        assertEq(directory.registeredBlock(bytes32(0)), 0);
        assertEq(vm.getNonce(vm.addr(TESTNET_KEY)), 1);
        assertEq(vm.getRecordedLogs().length, 0);
    }

    function test_RevertsOnAnUnknownChain() public {
        vm.chainId(5);
        DeployGhostDirectory script = new DeployGhostDirectory();
        vm.expectRevert(abi.encodeWithSelector(DeployScript.UnsupportedChain.selector, 5));
        script.run();
    }
}
