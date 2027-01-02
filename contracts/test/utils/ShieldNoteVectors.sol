// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";

struct ShieldNoteVector {
    string name;
    uint32 asset;
    uint256 value;
    uint256 messageNumber;
    bytes hiddenOwner;
    bytes memo;
    bytes16 memoTag;
}

library ShieldNoteVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/shield-notes.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "shield-notes";

    function read() internal view returns (ShieldNoteVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        require(sameString(VM.parseJsonString(json, ".format"), FORMAT), "vectors: unknown format");
        require(VM.parseJsonUint(json, ".version") == VERSION, "vectors: unknown version");
        require(sameString(VM.parseJsonString(json, ".suite"), SUITE), "vectors: wrong suite");
        vectors = new ShieldNoteVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function readVector(string memory json, string memory path) private pure returns (ShieldNoteVector memory vector) {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.asset = uint32(VM.parseJsonUint(json, string.concat(path, ".asset")));
        vector.value = VM.parseUint(VM.parseJsonString(json, string.concat(path, ".value")));
        vector.messageNumber = VM.parseJsonUint(json, string.concat(path, ".messageNumber"));
        vector.hiddenOwner = VM.parseJsonBytes(json, string.concat(path, ".hiddenOwner"));
        vector.memo = VM.parseJsonBytes(json, string.concat(path, ".memo"));
        vector.memoTag = bytes16(VM.parseJsonBytes(json, string.concat(path, ".memoTag")));
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
