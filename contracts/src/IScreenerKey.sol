// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

interface IScreenerKey {
    function screenerKeyHash() external view returns (bytes32);
}
