// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

interface ICommitteeKeys {
    function committeeKeyHash(uint8 node) external view returns (bytes32);
}
