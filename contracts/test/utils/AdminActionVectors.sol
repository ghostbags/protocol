// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";
import {PrecompileStub, PrecompileStubs} from "./PrecompileStub.sol";

struct AdminActionVector {
    string name;
    uint256 chainId;
    address admin;
    uint256 nonce;
    uint8 code;
    bytes data;
    bytes32 digest;
    bytes32 publicKey;
    bytes signature;
    address precompile;
    bytes input;
    bytes32 output;
}

library AdminActionVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/admin-actions.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "admin-actions";

    function read() internal view returns (AdminActionVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        requireEnvelope(json);
        vectors = new AdminActionVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function installStub(AdminActionVector[] memory vectors) internal {
        bytes32[] memory hashes = new bytes32[](vectors.length);
        for (uint256 i = 0; i < vectors.length; i++) {
            require(vectors[i].precompile == PrecompileStubs.SLH_DSA_SHA2_128S, "vectors: not an SLH-DSA vector");
            hashes[i] = keccak256(vectors[i].input);
        }
        address precompile = PrecompileStubs.SLH_DSA_SHA2_128S;
        VM.etch(precompile, bytes.concat(type(PrecompileStub).creationCode, abi.encode(hashes)));
        (bool success, bytes memory runtimeCode) = precompile.call("");
        require(success, "AdminActionVectors: stub constructor failed");
        VM.etch(precompile, runtimeCode);
    }

    function requireEnvelope(string memory json) private pure {
        require(sameString(VM.parseJsonString(json, ".format"), FORMAT), "vectors: unknown format");
        require(VM.parseJsonUint(json, ".version") == VERSION, "vectors: unknown version");
        require(sameString(VM.parseJsonString(json, ".suite"), SUITE), "vectors: wrong suite");
    }

    function readVector(string memory json, string memory path) private pure returns (AdminActionVector memory vector) {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.chainId = VM.parseUint(VM.parseJsonString(json, string.concat(path, ".chainId")));
        vector.admin = VM.parseJsonAddress(json, string.concat(path, ".admin"));
        vector.nonce = VM.parseUint(VM.parseJsonString(json, string.concat(path, ".nonce")));
        vector.code = uint8(VM.parseJsonUint(json, string.concat(path, ".code")));
        vector.data = VM.parseJsonBytes(json, string.concat(path, ".data"));
        vector.digest = VM.parseJsonBytes32(json, string.concat(path, ".digest"));
        vector.publicKey = VM.parseJsonBytes32(json, string.concat(path, ".publicKey"));
        vector.signature = VM.parseJsonBytes(json, string.concat(path, ".signature"));
        vector.precompile = VM.parseJsonAddress(json, string.concat(path, ".precompile"));
        vector.input = VM.parseJsonBytes(json, string.concat(path, ".input"));
        vector.output = VM.parseJsonBytes32(json, string.concat(path, ".output"));
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
