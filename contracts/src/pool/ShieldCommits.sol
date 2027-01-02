// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {ResultKind} from "../lib/ResultDigest.sol";
import {ShieldQueue} from "./ShieldQueue.sol";
import {SignedResult, SignedResults} from "./SignedResults.sol";

abstract contract ShieldCommits is ShieldQueue, SignedResults {
    event ShieldCommitted(uint256 indexed shieldId, uint256 leafIndex);

    error WrongProofHash(bytes32 proofHash, bytes32 expected);
    error ShieldCountMismatch(uint256 shields, uint256 commitments);
    error ShieldNotApproved(uint256 shieldId, ShieldStatus status);

    function commitShields(SignedResult calldata result, bytes calldata signatures) external {
        acceptSignedResult(ResultKind.CommitShields, result, signatures);
        (uint256[] memory shieldIds, bytes[] memory commitments, bytes[] memory memos) =
            abi.decode(result.publicData, (uint256[], bytes[], bytes[]));
        bytes32 expected = keccak256(abi.encodePacked(shieldIds));
        if (result.proofHash != expected) revert WrongProofHash(result.proofHash, expected);
        if (shieldIds.length != commitments.length) revert ShieldCountMismatch(shieldIds.length, commitments.length);
        uint256 firstLeafIndex = noteCount;
        for (uint256 i = 0; i < shieldIds.length; i++) {
            markCommitted(shieldIds[i]);
            emit ShieldCommitted(shieldIds[i], firstLeafIndex + i);
        }
        commitNotes(commitments, memos, result.newRoot);
    }

    function markCommitted(uint256 shieldId) private {
        Shield storage approved = shields[requireShield(shieldId)];
        if (approved.status != ShieldStatus.Approved) revert ShieldNotApproved(shieldId, approved.status);
        approved.status = ShieldStatus.Committed;
    }
}
