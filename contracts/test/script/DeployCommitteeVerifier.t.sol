// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {DeployCommitteeVerifier} from "../../script/DeployCommitteeVerifier.s.sol";
import {CommitteeVerifier} from "../../src/CommitteeVerifier.sol";

contract DeployCommitteeVerifierTest is Test {
    DeployCommitteeVerifier private script;

    function setUp() public {
        script = new DeployCommitteeVerifier();
        vm.setEnv("LOCAL_DEPLOYER_KEY", vm.toString(bytes32(uint256(0xA11CE))));
        vm.setEnv("TESTNET_DEPLOYER_KEY", vm.toString(bytes32(uint256(0xB0B))));
    }

    function test_DeploysTheVerifierWithTheKeysOfTheDeployedGhostAdmin() public {
        vm.chainId(1952);

        CommitteeVerifier verifier = script.run();

        assertEq(address(verifier.committeeKeys()), script.deployed("GhostAdmin"));
    }

    function test_RevertsOnAChainWithNoGhostAdmin() public {
        vm.expectRevert();
        script.run();
    }
}
