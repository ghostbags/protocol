// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {DeployGhostAccountFactory} from "../../script/DeployGhostAccountFactory.s.sol";
import {DeployScript} from "../../script/DeployScript.sol";
import {GhostAccountFactory} from "../../src/GhostAccountFactory.sol";

contract DeployGhostAccountFactoryTest is Test {
    uint256 private constant TESTNET_KEY = 0xB0B;

    function test_DeploysTheFactoryWithTheTestnetKey() public {
        vm.setEnv("TESTNET_DEPLOYER_KEY", vm.toString(bytes32(TESTNET_KEY)));
        vm.chainId(1952);

        GhostAccountFactory factory = new DeployGhostAccountFactory().run();

        assertGt(address(factory).code.length, 0);
        assertEq(factory.accountAddress(bytes32(uint256(1))).code.length, 0);
        assertEq(vm.getNonce(vm.addr(TESTNET_KEY)), 1);
    }

    function test_RevertsOnAnUnknownChain() public {
        vm.chainId(5);
        DeployGhostAccountFactory script = new DeployGhostAccountFactory();
        vm.expectRevert(abi.encodeWithSelector(DeployScript.UnsupportedChain.selector, 5));
        script.run();
    }
}
