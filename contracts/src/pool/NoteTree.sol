// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {INoteTree} from "../INoteTree.sol";
import {KoalaBearDigest} from "../lib/KoalaBearDigest.sol";
import {PoolBase} from "./PoolBase.sol";

abstract contract NoteTree is PoolBase, INoteTree {
    uint256 public constant TREE_CAPACITY = 2 ** 20;
    uint256 public constant ROOT_HISTORY = 100;
    bytes internal constant EMPTY_TREE_ROOT =
        hex"d0768e2d25370274bf2518480072d47893002c0d002cf033ae957c3dcf6b1f4bc861c043f43afe759c881a1bd9874d3d";

    uint256 public noteCount;
    bytes private root;
    bytes32 internal currentRootHash;
    bytes32[ROOT_HISTORY] private recentRootHashes;
    uint256 private rootChanges;
    mapping(bytes32 rootHash => bool) private isRecent;

    error NoCommitments();
    error MemoCountMismatch(uint256 commitments, uint256 memos);
    error InvalidCommitment(uint256 index);
    error InvalidRoot();
    error NoteTreeFull(uint256 noteCount, uint256 added);

    constructor() {
        storeRoot(EMPTY_TREE_ROOT);
    }

    function currentRoot() external view returns (bytes memory) {
        return root;
    }

    function isRecentRoot(bytes calldata candidate) external view returns (bool) {
        return isRecent[keccak256(candidate)];
    }

    function isRecentRootHash(bytes32 rootHash) internal view returns (bool) {
        return isRecent[rootHash];
    }

    function commitNotes(bytes[] memory commitments, bytes[] memory memos, bytes calldata newRoot) internal {
        checkNotes(commitments, memos);
        if (!KoalaBearDigest.isCanonical(newRoot)) revert InvalidRoot();
        uint256 firstLeafIndex = noteCount;
        noteCount = firstLeafIndex + commitments.length;
        storeRoot(newRoot);
        emit NotesCommitted(firstLeafIndex, commitments, memos, newRoot);
    }

    function checkNotes(bytes[] memory commitments, bytes[] memory memos) private view {
        if (commitments.length == 0) revert NoCommitments();
        if (memos.length != commitments.length) revert MemoCountMismatch(commitments.length, memos.length);
        if (noteCount + commitments.length > TREE_CAPACITY) revert NoteTreeFull(noteCount, commitments.length);
        for (uint256 i = 0; i < commitments.length; i++) {
            if (!KoalaBearDigest.isCanonical(commitments[i])) revert InvalidCommitment(i);
        }
    }

    function storeRoot(bytes memory next) private {
        bytes32 nextHash = keccak256(next);
        uint256 slot = rootChanges % ROOT_HISTORY;
        bytes32 evicted = recentRootHashes[slot];
        if (evicted != bytes32(0)) isRecent[evicted] = false;
        recentRootHashes[slot] = nextHash;
        isRecent[nextHash] = true;
        rootChanges++;
        currentRootHash = nextHash;
        root = next;
    }
}
