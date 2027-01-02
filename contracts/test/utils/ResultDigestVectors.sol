// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";
import {ResultKind} from "../../src/lib/ResultDigest.sol";

struct ResultDigestVector {
    string name;
    uint256 chainId;
    address pool;
    ResultKind kind;
    bytes32 proofHash;
    bytes publicData;
    bytes oldRoot;
    bytes newRoot;
    uint256 nonce;
    bytes32 domain;
    bytes32 publicDataHash;
    bytes encoded;
    bytes32 digest;
}

library ResultDigestVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/result-digests.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "result-digests";

    function read() internal view returns (ResultDigestVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        requireEnvelope(json);
        vectors = new ResultDigestVector[](VM.parseJsonArrayLength(json, ".vectors"));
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
        returns (ResultDigestVector memory vector)
    {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.chainId = VM.parseJsonUint(json, string.concat(path, ".chainId"));
        vector.pool = VM.parseJsonAddress(json, string.concat(path, ".pool"));
        vector.kind = parseKind(VM.parseJsonString(json, string.concat(path, ".kind")));
        vector.proofHash = VM.parseJsonBytes32(json, string.concat(path, ".proofHash"));
        vector.publicData = VM.parseJsonBytes(json, string.concat(path, ".publicData"));
        vector.oldRoot = VM.parseJsonBytes(json, string.concat(path, ".oldRoot"));
        vector.newRoot = VM.parseJsonBytes(json, string.concat(path, ".newRoot"));
        vector.nonce = VM.parseJsonUint(json, string.concat(path, ".nonce"));
        vector.domain = VM.parseJsonBytes32(json, string.concat(path, ".domain"));
        vector.publicDataHash = VM.parseJsonBytes32(json, string.concat(path, ".publicDataHash"));
        vector.encoded = VM.parseJsonBytes(json, string.concat(path, ".encoded"));
        vector.digest = VM.parseJsonBytes32(json, string.concat(path, ".digest"));
    }

    function parseKind(string memory kind) private pure returns (ResultKind) {
        if (sameString(kind, "transact")) {
            return ResultKind.Transact;
        }
        require(sameString(kind, "commitShields"), "vectors: unknown kind");
        return ResultKind.CommitShields;
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
