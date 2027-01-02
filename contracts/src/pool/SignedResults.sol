// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {ResultDigest, ResultKind} from "../lib/ResultDigest.sol";
import {NoteTree} from "./NoteTree.sol";

struct SignedResult {
    bytes32 proofHash;
    bytes publicData;
    bytes oldRoot;
    bytes newRoot;
    uint256 nonce;
}

abstract contract SignedResults is NoteTree {
    uint256 public nonce;

    error WrongNonce(uint256 nonce, uint256 expected);
    error WrongOldRoot();

    function resultDigest(ResultKind kind, SignedResult calldata result) public view returns (bytes32) {
        return ResultDigest.digest(
            block.chainid,
            address(this),
            kind,
            result.proofHash,
            result.publicData,
            result.oldRoot,
            result.newRoot,
            result.nonce
        );
    }

    function acceptSignedResult(ResultKind kind, SignedResult calldata result, bytes calldata signatures) internal {
        checkNonceAndOldRoot(result);
        acceptSignatures(kind, result, signatures);
    }

    function checkNonceAndOldRoot(SignedResult calldata result) internal view {
        uint256 expected = nonce;
        if (result.nonce != expected) revert WrongNonce(result.nonce, expected);
        if (keccak256(result.oldRoot) != currentRootHash) revert WrongOldRoot();
    }

    function acceptSignatures(ResultKind kind, SignedResult calldata result, bytes calldata signatures) internal {
        proofVerifier.verify(resultDigest(kind, result), signatures);
        nonce = result.nonce + 1;
    }
}
