// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {DeployScript} from "../../script/DeployScript.sol";
import {DeployTestToken} from "../../script/DeployTestToken.s.sol";
import {TestToken} from "../../src/testnet/TestToken.sol";

contract DeployTestTokenTest is Test {
    uint256 private constant TESTNET_KEY = 0xB0B;
    uint256 private constant MAINNET_KEY = 0xCAFE;

    function setUp() public {
        vm.setEnv("TESTNET_DEPLOYER_KEY", vm.toString(bytes32(TESTNET_KEY)));
        vm.setEnv("MAINNET_DEPLOYER_KEY", vm.toString(bytes32(MAINNET_KEY)));
    }

    function test_DeploysTheTestTokenOnTestnetWithTheDeployerAsMinter() public {
        vm.chainId(1952);

        TestToken token = new DeployTestToken().run();

        assertEq(token.decimals(), 6);
        assertEq(token.minter(), vm.addr(TESTNET_KEY));
        assertEq(token.totalSupply(), 0);
    }

    function test_RefusesMainnet() public {
        vm.chainId(196);
        DeployTestToken script = new DeployTestToken();

        vm.expectRevert(abi.encodeWithSelector(DeployScript.UnsupportedChain.selector, 196));
        script.run();
    }
}
