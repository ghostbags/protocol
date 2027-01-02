// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";
import {CommitteeSignature} from "../../src/CommitteeVerifier.sol";

contract OpenPrecompileStub {
    mapping(bytes32 inputHash => bool) private accepted;

    function accept(bytes32 inputHash) external {
        accepted[inputHash] = true;
    }

    fallback(bytes calldata input) external payable returns (bytes memory) {
        return abi.encode(accepted[keccak256(input)] ? uint256(1) : uint256(0));
    }
}

library TestCommittee {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address internal constant ML_DSA_65 = 0x786C617965720000000000000000000000000100;
    uint256 internal constant PUBLIC_KEY_LENGTH = 1952;
    uint256 internal constant SIGNATURE_LENGTH = 3309;
    uint8 internal constant SCREENER = 0xee;

    function install() internal {
        VM.etch(ML_DSA_65, type(OpenPrecompileStub).runtimeCode);
    }

    function acceptInput(bytes memory input) internal {
        OpenPrecompileStub(payable(ML_DSA_65)).accept(keccak256(input));
    }

    function publicKey(uint8 signer) internal pure returns (bytes memory key) {
        key = new bytes(PUBLIC_KEY_LENGTH);
        key[0] = 0xc0;
        key[1] = bytes1(signer);
    }

    function keyHashes() internal pure returns (bytes32[3] memory hashes) {
        for (uint8 node = 1; node <= 3; node++) {
            hashes[node - 1] = keccak256(publicKey(node));
        }
    }

    function signatureBytes(uint8 signer, bytes32 digest) internal pure returns (bytes memory signature) {
        signature = new bytes(SIGNATURE_LENGTH);
        bytes32 seed = keccak256(abi.encode(signer, digest));
        for (uint256 i = 0; i < 32; i++) {
            signature[i] = seed[i];
        }
    }

    function sign(uint8 signer, bytes32 digest) internal returns (bytes memory signature) {
        signature = signatureBytes(signer, digest);
        acceptInput(bytes.concat(publicKey(signer), signature, abi.encodePacked(digest)));
    }

    function entry(uint8 node, bytes32 digest) internal returns (CommitteeSignature memory) {
        return CommitteeSignature({node: node, publicKey: publicKey(node), signature: sign(node, digest)});
    }

    function signatures(bytes32 digest, uint8 first, uint8 second) internal returns (bytes memory) {
        CommitteeSignature[] memory entries = new CommitteeSignature[](2);
        entries[0] = entry(first, digest);
        entries[1] = entry(second, digest);
        return abi.encode(entries);
    }

    function signatures(bytes32 digest) internal returns (bytes memory) {
        CommitteeSignature[] memory entries = new CommitteeSignature[](3);
        for (uint8 node = 1; node <= 3; node++) {
            entries[node - 1] = entry(node, digest);
        }
        return abi.encode(entries);
    }

    function oneSignature(bytes32 digest, uint8 node) internal returns (bytes memory) {
        CommitteeSignature[] memory entries = new CommitteeSignature[](1);
        entries[0] = entry(node, digest);
        return abi.encode(entries);
    }

    function screenerSignature(bytes32 digest) internal returns (bytes memory) {
        return abi.encode(publicKey(SCREENER), sign(SCREENER, digest));
    }
}
