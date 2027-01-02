// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {BundleCommitment} from "./lib/BundleCommitment.sol";

contract GhostDirectory {
    mapping(bytes32 commitment => uint256 blockNumber) public registeredBlock;

    event BundleRegistered(bytes32 indexed commitment, bytes keyBundle);

    error BundleAlreadyRegistered(bytes32 commitment, uint256 blockNumber);

    function registerBundle(bytes calldata keyBundle) external returns (bytes32 commitment) {
        commitment = BundleCommitment.commitment(keyBundle);
        uint256 registered = registeredBlock[commitment];
        if (registered != 0) revert BundleAlreadyRegistered(commitment, registered);
        registeredBlock[commitment] = block.number;
        emit BundleRegistered(commitment, keyBundle);
    }
}
