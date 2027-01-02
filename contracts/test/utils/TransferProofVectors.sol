// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";

struct TransferProofVector {
    string name;
    uint256 chainId;
    address pool;
    bytes[2] memos;
    bytes32 memoHash;
    bytes[2] roots;
    bytes[2] nullifiers;
    bytes[2] commitments;
    uint32 asset;
    uint256 fee;
    bytes32 proofHash;
}

library TransferProofVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/transfer-proofs.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "transfer-proofs";

    function read() internal view returns (TransferProofVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        require(sameString(VM.parseJsonString(json, ".format"), FORMAT), "vectors: unknown format");
        require(VM.parseJsonUint(json, ".version") == VERSION, "vectors: unknown version");
        require(sameString(VM.parseJsonString(json, ".suite"), SUITE), "vectors: wrong suite");
        vectors = new TransferProofVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function readVector(string memory json, string memory path)
        private
        pure
        returns (TransferProofVector memory vector)
    {
        string memory statement = string.concat(path, ".statement");
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.chainId = VM.parseUint(VM.parseJsonString(json, string.concat(path, ".chainId")));
        vector.pool = VM.parseJsonAddress(json, string.concat(path, ".pool"));
        vector.memos = pair(VM.parseJsonBytesArray(json, string.concat(path, ".memos")));
        vector.memoHash = VM.parseJsonBytes32(json, string.concat(path, ".memoHash"));
        vector.roots = bareHexPair(json, string.concat(statement, ".roots"));
        vector.nullifiers = bareHexPair(json, string.concat(statement, ".nullifiers"));
        vector.commitments = bareHexPair(json, string.concat(statement, ".commitments"));
        vector.asset = uint32(VM.parseJsonUint(json, string.concat(statement, ".asset")));
        vector.fee = VM.parseUint(VM.parseJsonString(json, string.concat(statement, ".fee")));
        vector.proofHash = VM.parseJsonBytes32(json, string.concat(path, ".proofHash"));
    }

    function bareHexPair(string memory json, string memory path) private pure returns (bytes[2] memory values) {
        string[] memory items = VM.parseJsonStringArray(json, path);
        require(items.length == 2, "vectors: expected 2 values");
        values[0] = VM.parseBytes(string.concat("0x", items[0]));
        values[1] = VM.parseBytes(string.concat("0x", items[1]));
    }

    function pair(bytes[] memory items) private pure returns (bytes[2] memory values) {
        require(items.length == 2, "vectors: expected 2 values");
        values[0] = items[0];
        values[1] = items[1];
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
