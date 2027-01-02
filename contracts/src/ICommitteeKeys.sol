// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

interface ICommitteeKeys {
    function committeeKeyHashes() external view returns (bytes32[3] memory);
}
