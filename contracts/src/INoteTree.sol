// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

interface INoteTree {
    event NotesCommitted(uint256 indexed firstLeafIndex, bytes[] commitments, bytes[] memos, bytes newRoot);

    function noteCount() external view returns (uint256);

    function currentRoot() external view returns (bytes memory);
}
