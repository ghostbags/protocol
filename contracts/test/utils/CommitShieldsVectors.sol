// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";

struct CommitShieldsVectorShield {
    uint256 shieldId;
    uint32 asset;
    uint256 netAmount;
    bytes hiddenOwner;
    bytes memo;
}

struct CommitShieldsVector {
    string name;
    uint256 chainId;
    address pool;
    uint256 nonce;
    uint256 firstLeafIndex;
    CommitShieldsVectorShield[] shields;
    bytes[] commitments;
    bytes32 proofHash;
    bytes publicData;
    bytes oldRoot;
    bytes newRoot;
    bytes32 digest;
}

library CommitShieldsVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/commit-shields.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "commit-shields";

    function read() internal view returns (CommitShieldsVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        require(sameString(VM.parseJsonString(json, ".format"), FORMAT), "vectors: unknown format");
        require(VM.parseJsonUint(json, ".version") == VERSION, "vectors: unknown version");
        require(sameString(VM.parseJsonString(json, ".suite"), SUITE), "vectors: wrong suite");
        vectors = new CommitShieldsVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function readVector(string memory json, string memory path)
        private
        pure
        returns (CommitShieldsVector memory vector)
    {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.chainId = VM.parseUint(VM.parseJsonString(json, string.concat(path, ".chainId")));
        vector.pool = VM.parseJsonAddress(json, string.concat(path, ".pool"));
        vector.nonce = VM.parseUint(VM.parseJsonString(json, string.concat(path, ".nonce")));
        vector.firstLeafIndex = VM.parseJsonUint(json, string.concat(path, ".firstLeafIndex"));
        vector.shields = readShields(json, string.concat(path, ".shields"));
        vector.commitments = VM.parseJsonBytesArray(json, string.concat(path, ".commitments"));
        vector.proofHash = VM.parseJsonBytes32(json, string.concat(path, ".proofHash"));
        vector.publicData = VM.parseJsonBytes(json, string.concat(path, ".publicData"));
        vector.oldRoot = VM.parseJsonBytes(json, string.concat(path, ".oldRoot"));
        vector.newRoot = VM.parseJsonBytes(json, string.concat(path, ".newRoot"));
        vector.digest = VM.parseJsonBytes32(json, string.concat(path, ".digest"));
    }

    function readShields(string memory json, string memory path)
        private
        pure
        returns (CommitShieldsVectorShield[] memory shields)
    {
        shields = new CommitShieldsVectorShield[](VM.parseJsonArrayLength(json, path));
        for (uint256 i = 0; i < shields.length; i++) {
            string memory at = string.concat(path, "[", VM.toString(i), "]");
            shields[i].shieldId = VM.parseUint(VM.parseJsonString(json, string.concat(at, ".shieldId")));
            shields[i].asset = uint32(VM.parseJsonUint(json, string.concat(at, ".asset")));
            shields[i].netAmount = VM.parseUint(VM.parseJsonString(json, string.concat(at, ".netAmount")));
            shields[i].hiddenOwner = VM.parseJsonBytes(json, string.concat(at, ".hiddenOwner"));
            shields[i].memo = VM.parseJsonBytes(json, string.concat(at, ".memo"));
        }
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
