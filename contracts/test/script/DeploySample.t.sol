// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {DeploySample} from "../../script/DeploySample.s.sol";
import {DeployScript} from "../../script/DeployScript.sol";
import {Sample} from "../../src/Sample.sol";

contract DeploySampleTest is Test {
    uint256 private constant LOCAL_KEY = 0xA11CE;
    uint256 private constant TESTNET_KEY = 0xB0B;
    uint256 private constant MAINNET_KEY = 0xCAFE;

    DeploySample private script;

    function setUp() public {
        script = new DeploySample();
        vm.setEnv("LOCAL_DEPLOYER_KEY", vm.toString(bytes32(LOCAL_KEY)));
        vm.setEnv("TESTNET_DEPLOYER_KEY", vm.toString(bytes32(TESTNET_KEY)));
        vm.setEnv("MAINNET_DEPLOYER_KEY", vm.toString(bytes32(MAINNET_KEY)));
    }

    function test_DeploysSampleOnALocalChainWithTheLocalKey() public {
        Sample sample = script.run();
        assertGt(address(sample).code.length, 0);
        assertEq(sample.deployer(), vm.addr(LOCAL_KEY));
    }

    function test_DeploysOnTestnetWithTheTestnetKey() public {
        vm.chainId(1952);
        Sample sample = script.run();
        assertEq(sample.deployer(), vm.addr(TESTNET_KEY));
    }

    function test_DeploysOnMainnetOnlyWithTheMainnetKey() public {
        vm.chainId(196);
        Sample sample = script.run();
        assertEq(sample.deployer(), vm.addr(MAINNET_KEY));
        assertNotEq(sample.deployer(), vm.addr(TESTNET_KEY));
        assertNotEq(sample.deployer(), vm.addr(LOCAL_KEY));
    }

    function test_RevertsOnAnUnknownChain() public {
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(DeployScript.UnsupportedChain.selector, 1));
        script.run();
    }
}
