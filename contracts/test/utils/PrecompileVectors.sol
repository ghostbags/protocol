// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";

struct PrecompileVector {
    string name;
    address precompile;
    bytes publicKey;
    bytes message;
    bytes signature;
    bytes input;
    bytes32 output;
}

library PrecompileVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/precompile-signatures.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "precompile-signatures";

    function read() internal view returns (PrecompileVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        requireEnvelope(json);
        vectors = new PrecompileVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function concat(PrecompileVector[] memory a, PrecompileVector[] memory b)
        internal
        pure
        returns (PrecompileVector[] memory all)
    {
        all = new PrecompileVector[](a.length + b.length);
        for (uint256 i = 0; i < a.length; i++) {
            all[i] = a[i];
        }
        for (uint256 i = 0; i < b.length; i++) {
            all[a.length + i] = b[i];
        }
    }

    function requireEnvelope(string memory json) private pure {
        require(sameString(VM.parseJsonString(json, ".format"), FORMAT), "vectors: unknown format");
        require(VM.parseJsonUint(json, ".version") == VERSION, "vectors: unknown version");
        require(sameString(VM.parseJsonString(json, ".suite"), SUITE), "vectors: wrong suite");
    }

    function readVector(string memory json, string memory path) private pure returns (PrecompileVector memory vector) {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.precompile = VM.parseJsonAddress(json, string.concat(path, ".precompile"));
        vector.publicKey = VM.parseJsonBytes(json, string.concat(path, ".publicKey"));
        vector.message = VM.parseJsonBytes(json, string.concat(path, ".message"));
        vector.signature = VM.parseJsonBytes(json, string.concat(path, ".signature"));
        vector.input = VM.parseJsonBytes(json, string.concat(path, ".input"));
        vector.output = VM.parseJsonBytes32(json, string.concat(path, ".output"));
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
