// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";
import {PrecompileStub, PrecompileStubs} from "./PrecompileStub.sol";

struct CommitteeSignatureVector {
    string name;
    uint8 node;
    bytes publicKey;
    bytes32 keyHash;
    string result;
    bytes32 message;
    bytes signature;
    address precompile;
    bytes input;
    bytes32 output;
}

library CommitteeSignatureVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/committee-signatures.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "committee-signatures";

    function read() internal view returns (CommitteeSignatureVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        requireEnvelope(json);
        vectors = new CommitteeSignatureVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function installStub(CommitteeSignatureVector[] memory vectors) internal {
        bytes32[] memory hashes = new bytes32[](vectors.length);
        for (uint256 i = 0; i < vectors.length; i++) {
            require(vectors[i].precompile == PrecompileStubs.ML_DSA_65, "vectors: not an ML-DSA-65 vector");
            hashes[i] = keccak256(vectors[i].input);
        }
        address precompile = PrecompileStubs.ML_DSA_65;
        VM.etch(precompile, bytes.concat(type(PrecompileStub).creationCode, abi.encode(hashes)));
        (bool success, bytes memory runtimeCode) = precompile.call("");
        require(success, "CommitteeSignatureVectors: stub constructor failed");
        VM.etch(precompile, runtimeCode);
    }

    function requireEnvelope(string memory json) private pure {
        require(sameString(VM.parseJsonString(json, ".format"), FORMAT), "vectors: unknown format");
        require(VM.parseJsonUint(json, ".version") == VERSION, "vectors: unknown version");
        require(sameString(VM.parseJsonString(json, ".suite"), SUITE), "vectors: wrong suite");
    }

    function readVector(string memory json, string memory path)
        private
        pure
        returns (CommitteeSignatureVector memory vector)
    {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.node = uint8(VM.parseJsonUint(json, string.concat(path, ".node")));
        vector.publicKey = VM.parseJsonBytes(json, string.concat(path, ".publicKey"));
        vector.keyHash = VM.parseJsonBytes32(json, string.concat(path, ".keyHash"));
        vector.result = VM.parseJsonString(json, string.concat(path, ".result"));
        vector.message = VM.parseJsonBytes32(json, string.concat(path, ".message"));
        vector.signature = VM.parseJsonBytes(json, string.concat(path, ".signature"));
        vector.precompile = VM.parseJsonAddress(json, string.concat(path, ".precompile"));
        vector.input = VM.parseJsonBytes(json, string.concat(path, ".input"));
        vector.output = VM.parseJsonBytes32(json, string.concat(path, ".output"));
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
