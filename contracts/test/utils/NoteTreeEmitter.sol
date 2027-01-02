// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {INoteTree} from "../../src/INoteTree.sol";

contract NoteTreeEmitter is INoteTree {
    uint256 public noteCount;
    bytes private root;

    constructor(bytes memory firstRoot) {
        root = firstRoot;
    }

    function currentRoot() external view returns (bytes memory) {
        return root;
    }

    function commitNotes(bytes[] calldata commitments, bytes[] calldata memos, bytes calldata newRoot) external {
        emit NotesCommitted(noteCount, commitments, memos, newRoot);
        noteCount += commitments.length;
        root = newRoot;
    }
}
