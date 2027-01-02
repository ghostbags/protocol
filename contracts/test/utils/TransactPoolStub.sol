// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {INoteTree} from "../../src/INoteTree.sol";
import {IPoolSettings} from "../../src/pool/PoolSettings.sol";

contract TransactPoolStub is INoteTree {
    uint256 public noteCount;
    uint256 public nonce;
    IPoolSettings public immutable settings;
    bytes private root;
    mapping(bytes32 nullifierHash => bool) private spent;

    constructor(bytes memory firstRoot, IPoolSettings settings_) {
        root = firstRoot;
        settings = settings_;
    }

    function currentRoot() external view returns (bytes memory) {
        return root;
    }

    function nullifierSpent(bytes calldata nullifier) external view returns (bool) {
        return spent[keccak256(nullifier)];
    }

    function commitNotes(bytes[] calldata commitments, bytes[] calldata memos, bytes calldata newRoot) external {
        emit NotesCommitted(noteCount, commitments, memos, newRoot);
        noteCount += commitments.length;
        root = newRoot;
        nonce += 1;
    }

    function spend(bytes[] calldata nullifiers) external {
        for (uint256 i = 0; i < nullifiers.length; i++) {
            spent[keccak256(nullifiers[i])] = true;
        }
    }
}
