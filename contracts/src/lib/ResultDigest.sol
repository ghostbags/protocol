// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

enum ResultKind {
    Transact,
    CommitShields
}

library ResultDigest {
    bytes12 internal constant TAG = "GhostBags.v1";
    uint256 internal constant ROOT_LENGTH = 48;

    error InvalidRootLength(uint256 length);

    function domain(uint256 chainId, address verifyingContract) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(TAG, chainId, verifyingContract));
    }

    function digest(
        uint256 chainId,
        address pool,
        ResultKind kind,
        bytes32 proofHash,
        bytes memory publicData,
        bytes memory oldRoot,
        bytes memory newRoot,
        uint256 nonce
    ) internal pure returns (bytes32) {
        bytes memory head = abi.encodePacked(TAG, chainId, pool, kind, proofHash, keccak256(publicData));
        return keccak256(bytes.concat(head, checkedRoot(oldRoot), checkedRoot(newRoot), bytes32(nonce)));
    }

    function checkedRoot(bytes memory root) private pure returns (bytes memory) {
        if (root.length != ROOT_LENGTH) {
            revert InvalidRootLength(root.length);
        }
        return root;
    }
}
