// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {DeployCommitteeVerifier} from "../../script/DeployCommitteeVerifier.s.sol";
import {CommitteeVerifier} from "../../src/CommitteeVerifier.sol";

contract DeployCommitteeVerifierTest is Test {
    string private constant TESTNET_CONFIG = "config/committee/1952.json";

    DeployCommitteeVerifier private script;

    function setUp() public {
        script = new DeployCommitteeVerifier();
        vm.setEnv("LOCAL_DEPLOYER_KEY", vm.toString(bytes32(uint256(0xA11CE))));
        vm.setEnv("TESTNET_DEPLOYER_KEY", vm.toString(bytes32(uint256(0xB0B))));
    }

    function test_DeploysTheTestnetCommitteeKeysFromItsConfigFile() public {
        vm.chainId(1952);
        CommitteeVerifier verifier = script.run();

        string memory json = vm.readFile(TESTNET_CONFIG);
        assertEq(vm.parseJsonUint(json, ".chainId"), 1952);
        for (uint8 node = 1; node <= 3; node++) {
            string memory path = string.concat(".nodes[", vm.toString(node - 1), "]");
            bytes memory publicKey = vm.parseJsonBytes(json, string.concat(path, ".publicKey"));
            assertEq(vm.parseJsonUint(json, string.concat(path, ".node")), node);
            assertEq(publicKey.length, 1952);
            assertEq(vm.parseJsonBytes32(json, string.concat(path, ".keyHash")), keccak256(publicKey));
            assertEq(verifier.keyHash(node), keccak256(publicKey));
        }
    }

    function test_RevertsOnAChainWithNoCommitteeConfig() public {
        vm.expectRevert();
        script.run();
    }
}
