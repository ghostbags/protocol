// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";

struct UnshieldProofVector {
    string name;
    uint256 chainId;
    address pool;
    address token;
    uint256 appId;
    uint16 maxAppFeeBps;
    bytes changeMemo;
    bytes32 memoHash;
    bytes publicData;
    bytes32 proofHash;
}

library UnshieldProofVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/unshield-proofs.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "unshield-proofs";

    function read() internal view returns (UnshieldProofVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        require(sameString(VM.parseJsonString(json, ".format"), FORMAT), "vectors: unknown format");
        require(VM.parseJsonUint(json, ".version") == VERSION, "vectors: unknown version");
        require(sameString(VM.parseJsonString(json, ".suite"), SUITE), "vectors: wrong suite");
        vectors = new UnshieldProofVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function readVector(string memory json, string memory path)
        private
        pure
        returns (UnshieldProofVector memory vector)
    {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.chainId = VM.parseUint(VM.parseJsonString(json, string.concat(path, ".chainId")));
        vector.pool = VM.parseJsonAddress(json, string.concat(path, ".pool"));
        vector.token = VM.parseJsonAddress(json, string.concat(path, ".token"));
        vector.appId = VM.parseUint(VM.parseJsonString(json, string.concat(path, ".appId")));
        vector.maxAppFeeBps = uint16(VM.parseJsonUint(json, string.concat(path, ".maxAppFeeBps")));
        vector.changeMemo = VM.parseJsonBytes(json, string.concat(path, ".changeMemo"));
        vector.memoHash = VM.parseJsonBytes32(json, string.concat(path, ".memoHash"));
        vector.publicData = VM.parseJsonBytes(json, string.concat(path, ".publicData"));
        vector.proofHash = VM.parseJsonBytes32(json, string.concat(path, ".proofHash"));
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
