// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";
import {PrecompileVector} from "./PrecompileVectors.sol";

struct AppRegistrationVector {
    string name;
    uint256 chainId;
    address ghostPass;
    address holder;
    string appName;
    address feeRecipient;
    uint16 feeBps;
    uint256 nonce;
    bytes publicKey;
    bytes32 publicKeyHash;
    bytes encoded;
    bytes32 digest;
    bytes signature;
    address precompile;
    bytes input;
    bytes32 output;
}

library AppRegistrationVectors {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string internal constant FILE = "../vectors/app-registrations.json";
    string internal constant FORMAT = "ghostbags-test-vectors";
    uint256 internal constant VERSION = 1;
    string internal constant SUITE = "app-registrations";

    function read() internal view returns (AppRegistrationVector[] memory vectors) {
        string memory json = VM.readFile(FILE);
        requireEnvelope(json);
        vectors = new AppRegistrationVector[](VM.parseJsonArrayLength(json, ".vectors"));
        for (uint256 i = 0; i < vectors.length; i++) {
            vectors[i] = readVector(json, string.concat(".vectors[", VM.toString(i), "]"));
        }
    }

    function asPrecompileVectors(AppRegistrationVector[] memory vectors)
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
        returns (AppRegistrationVector memory vector)
    {
        vector.name = VM.parseJsonString(json, string.concat(path, ".name"));
        vector.chainId = VM.parseJsonUint(json, string.concat(path, ".chainId"));
        vector.ghostPass = VM.parseJsonAddress(json, string.concat(path, ".ghostPass"));
        vector.holder = VM.parseJsonAddress(json, string.concat(path, ".holder"));
        vector.appName = VM.parseJsonString(json, string.concat(path, ".appName"));
        vector.feeRecipient = VM.parseJsonAddress(json, string.concat(path, ".feeRecipient"));
        vector.feeBps = uint16(VM.parseJsonUint(json, string.concat(path, ".feeBps")));
        vector.nonce = VM.parseJsonUint(json, string.concat(path, ".nonce"));
        vector.publicKey = VM.parseJsonBytes(json, string.concat(path, ".publicKey"));
        vector.publicKeyHash = VM.parseJsonBytes32(json, string.concat(path, ".publicKeyHash"));
        vector.encoded = VM.parseJsonBytes(json, string.concat(path, ".encoded"));
        vector.digest = VM.parseJsonBytes32(json, string.concat(path, ".digest"));
        vector.signature = VM.parseJsonBytes(json, string.concat(path, ".signature"));
        vector.precompile = VM.parseJsonAddress(json, string.concat(path, ".precompile"));
        vector.input = VM.parseJsonBytes(json, string.concat(path, ".input"));
        vector.output = VM.parseJsonBytes32(json, string.concat(path, ".output"));
    }

    function sameString(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
