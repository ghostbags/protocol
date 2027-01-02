// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";

struct BundleCommitmentVector {
    string name;
    bytes keyBundle;
    bytes32 addressHash;
    string ghostAddress;
    bytes32 commitment;
}

library BundleCommitmentVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/bundle-commitments.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "bundle-commitments";

    function read() internal view returns (BundleCommitmentVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        requireEnvelope(json);
        vectors = new BundleCommitmentVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function requireEnvelope(string memory json) private pure {
        require(sameString(VM.parseJsonString(json, ".format"), FORMAT), "vectors: unknown format");
        require(VM.parseJsonUint(json, ".version") == VERSION, "vectors: unknown version");
        require(sameString(VM.parseJsonString(json, ".suite"), SUITE), "vectors: wrong suite");
    }

    function readVector(string memory json, string memory path)
        private
        pure
        returns (BundleCommitmentVector memory vector)
    {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.keyBundle = VM.parseJsonBytes(json, string.concat(path, ".keyBundle"));
        vector.addressHash = VM.parseJsonBytes32(json, string.concat(path, ".addressHash"));
        vector.ghostAddress = VM.parseJsonString(json, string.concat(path, ".ghostAddress"));
        vector.commitment = VM.parseJsonBytes32(json, string.concat(path, ".commitment"));
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
