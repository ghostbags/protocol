// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {DeployScript} from "./DeployScript.sol";
import {CommitteeVerifier} from "../src/CommitteeVerifier.sol";

contract DeployCommitteeVerifier is DeployScript {
    error CommitteeConfigMismatch(uint256 node);

    function run() external broadcastAsDeployer returns (CommitteeVerifier verifier) {
        verifier = new CommitteeVerifier(committeeKeyHashes());
    }

    function committeeKeyHashes() internal view returns (bytes32[3] memory keyHashes) {
        string memory json = vm.readFile(string.concat("config/committee/", vm.toString(block.chainid), ".json"));
        if (vm.parseJsonUint(json, ".chainId") != block.chainid) {
            revert CommitteeConfigMismatch(0);
        }
        for (uint256 node = 1; node <= 3; node++) {
            string memory path = string.concat(".nodes[", vm.toString(node - 1), "]");
            bytes32 keyHash = keccak256(vm.parseJsonBytes(json, string.concat(path, ".publicKey")));
            bool matches = vm.parseJsonUint(json, string.concat(path, ".node")) == node
                && vm.parseJsonBytes32(json, string.concat(path, ".keyHash")) == keyHash;
            if (!matches) {
                revert CommitteeConfigMismatch(node);
            }
            keyHashes[node - 1] = keyHash;
        }
    }
}
