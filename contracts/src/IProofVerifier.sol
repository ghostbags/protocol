// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

interface IProofVerifier {
    function verify(bytes32 digest, bytes calldata signatures) external view;
}
