// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {ICommitteeKeys} from "./ICommitteeKeys.sol";
import {IProofVerifier} from "./IProofVerifier.sol";
import {MlDsa65} from "./lib/MlDsa65.sol";

struct CommitteeSignature {
    uint8 node;
    bytes publicKey;
    bytes signature;
}

contract CommitteeVerifier is IProofVerifier {
    uint8 public constant COMMITTEE_SIZE = 3;
    uint8 public constant THRESHOLD = 2;

    ICommitteeKeys public immutable committeeKeys;

    error ZeroAddress();
    error UnknownNode(uint8 node);
    error NotEnoughSignatures(uint256 count, uint256 threshold);
    error NodesNotAscending(uint8 node);
    error WrongPublicKey(uint8 node);
    error InvalidSignature(uint8 node);

    constructor(ICommitteeKeys committeeKeys_) {
        if (address(committeeKeys_) == address(0)) revert ZeroAddress();
        committeeKeys = committeeKeys_;
    }

    function keyHash(uint8 node) external view returns (bytes32) {
        return keyHashOf(committeeKeys.committeeKeyHashes(), node);
    }

    function verify(bytes32 digest, bytes calldata signatures) external view {
        CommitteeSignature[] memory entries = abi.decode(signatures, (CommitteeSignature[]));
        if (entries.length < THRESHOLD) {
            revert NotEnoughSignatures(entries.length, THRESHOLD);
        }
        bytes32[3] memory keyHashes = committeeKeys.committeeKeyHashes();
        bytes memory message = abi.encodePacked(digest);
        uint8 previous = 0;
        for (uint256 i = 0; i < entries.length; i++) {
            CommitteeSignature memory entry = entries[i];
            bytes32 expectedKeyHash = keyHashOf(keyHashes, entry.node);
            if (entry.node <= previous) {
                revert NodesNotAscending(entry.node);
            }
            requireValidSignature(entry, expectedKeyHash, message);
            previous = entry.node;
        }
    }

    function requireValidSignature(CommitteeSignature memory entry, bytes32 expectedKeyHash, bytes memory message)
        private
        view
    {
        if (keccak256(entry.publicKey) != expectedKeyHash) {
            revert WrongPublicKey(entry.node);
        }
        if (!MlDsa65.verify(entry.publicKey, entry.signature, message)) {
            revert InvalidSignature(entry.node);
        }
    }

    function keyHashOf(bytes32[3] memory keyHashes, uint8 node) private pure returns (bytes32) {
        if (node == 0 || node > COMMITTEE_SIZE) {
            revert UnknownNode(node);
        }
        return keyHashes[node - 1];
    }
}
