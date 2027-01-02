// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";
import {PrecompileVector} from "./PrecompileVectors.sol";

struct ScreeningBatchVector {
    string name;
    bytes publicKey;
    bytes32 keyHash;
    uint256 chainId;
    address pool;
    bool approve;
    uint256[] shieldIds;
    bytes32 digest;
    bytes signature;
    bytes screenerSignature;
    address precompile;
    bytes input;
    bytes32 output;
}

library ScreeningBatchVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/screening-batches.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "screening-batches";

    function read() internal view returns (ScreeningBatchVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        requireEnvelope(json);
        vectors = new ScreeningBatchVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function asPrecompileVectors(ScreeningBatchVector[] memory vectors)
        internal
        pure
        returns (PrecompileVector[] memory precompileVectors)
    {
        precompileVectors = new PrecompileVector[](vectors.length);
        for (uint256 i = 0; i < vectors.length; i++) {
            precompileVectors[i] = PrecompileVector({
                name: vectors[i].name,
                precompile: vectors[i].precompile,
                publicKey: vectors[i].publicKey,
                message: abi.encodePacked(vectors[i].digest),
                signature: vectors[i].signature,
                input: vectors[i].input,
                output: vectors[i].output
            });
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
        returns (ScreeningBatchVector memory vector)
    {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.publicKey = VM.parseJsonBytes(json, string.concat(path, ".publicKey"));
        vector.keyHash = VM.parseJsonBytes32(json, string.concat(path, ".keyHash"));
        vector.chainId = VM.parseJsonUint(json, string.concat(path, ".chainId"));
        vector.pool = VM.parseJsonAddress(json, string.concat(path, ".pool"));
        vector.approve = parseDecision(VM.parseJsonString(json, string.concat(path, ".decision")));
        vector.shieldIds = VM.parseJsonUintArray(json, string.concat(path, ".shieldIds"));
        vector.digest = VM.parseJsonBytes32(json, string.concat(path, ".digest"));
        vector.signature = VM.parseJsonBytes(json, string.concat(path, ".signature"));
        vector.screenerSignature = VM.parseJsonBytes(json, string.concat(path, ".screenerSignature"));
        vector.precompile = VM.parseJsonAddress(json, string.concat(path, ".precompile"));
        vector.input = VM.parseJsonBytes(json, string.concat(path, ".input"));
        vector.output = VM.parseJsonBytes32(json, string.concat(path, ".output"));
    }

    function parseDecision(string memory decision) private pure returns (bool) {
        if (sameString(decision, "approve")) return true;
        require(sameString(decision, "reject"), "vectors: unknown decision");
        return false;
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
