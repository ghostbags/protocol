// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";
import {PrecompileVector} from "./PrecompileVectors.sol";

struct AccountExecuteVector {
    string name;
    uint256 chainId;
    address account;
    address to;
    uint256 value;
    bytes data;
    uint256 nonce;
    uint256 accountKeyIndex;
    bytes publicKey;
    bytes32 publicKeyHash;
    bytes encoded;
    bytes32 digest;
    bytes mlDsaSignature;
    bytes signature;
    address precompile;
    bytes input;
    bytes32 output;
}

library AccountExecuteVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/account-executes.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "account-executes";

    function read() internal view returns (AccountExecuteVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        requireEnvelope(json);
        vectors = new AccountExecuteVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function asPrecompileVectors(AccountExecuteVector[] memory vectors)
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
                signature: vectors[i].mlDsaSignature,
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
        returns (AccountExecuteVector memory vector)
    {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.chainId = VM.parseJsonUint(json, string.concat(path, ".chainId"));
        vector.account = VM.parseJsonAddress(json, string.concat(path, ".account"));
        vector.to = VM.parseJsonAddress(json, string.concat(path, ".to"));
        vector.value = VM.parseJsonUint(json, string.concat(path, ".value"));
        vector.data = VM.parseJsonBytes(json, string.concat(path, ".data"));
        vector.nonce = VM.parseJsonUint(json, string.concat(path, ".nonce"));
        vector.accountKeyIndex = VM.parseJsonUint(json, string.concat(path, ".accountKeyIndex"));
        vector.publicKey = VM.parseJsonBytes(json, string.concat(path, ".publicKey"));
        vector.publicKeyHash = VM.parseJsonBytes32(json, string.concat(path, ".publicKeyHash"));
        vector.encoded = VM.parseJsonBytes(json, string.concat(path, ".encoded"));
        vector.digest = VM.parseJsonBytes32(json, string.concat(path, ".digest"));
        vector.mlDsaSignature = VM.parseJsonBytes(json, string.concat(path, ".mlDsaSignature"));
        vector.signature = VM.parseJsonBytes(json, string.concat(path, ".signature"));
        vector.precompile = VM.parseJsonAddress(json, string.concat(path, ".precompile"));
        vector.input = VM.parseJsonBytes(json, string.concat(path, ".input"));
        vector.output = VM.parseJsonBytes32(json, string.concat(path, ".output"));
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
