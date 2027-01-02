// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";

library EmptySubtreeVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/empty-subtrees.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "empty-subtrees";

    function rootAt(uint256 height) internal view returns (bytes memory root) {
        string memory json = VM.readFile(FILE);
        require(sameString(VM.parseJsonString(json, ".format"), FORMAT), "vectors: unknown format");
        require(VM.parseJsonUint(json, ".version") == VERSION, "vectors: unknown version");
        require(sameString(VM.parseJsonString(json, ".suite"), SUITE), "vectors: wrong suite");
        string memory path = string.concat(".vectors[", VM.toString(height), "]");
        require(VM.parseJsonUint(json, string.concat(path, ".height")) == height, "vectors: height out of order");
        root = VM.parseJsonBytes(json, string.concat(path, ".root"));
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
