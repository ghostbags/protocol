// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {GhostPass} from "../GhostPass.sol";
import {IProofVerifier} from "../IProofVerifier.sol";
import {IPoolSettings} from "./PoolSettings.sol";

abstract contract PoolBase {
    IPoolSettings public immutable settings;
    GhostPass public immutable ghostPass;
    IProofVerifier public immutable proofVerifier;

    uint256 public totalValue;

    error ZeroAddress();

    constructor(IPoolSettings settings_, GhostPass ghostPass_, IProofVerifier proofVerifier_) {
        if (address(settings_) == address(0) || address(ghostPass_) == address(0)) revert ZeroAddress();
        if (address(proofVerifier_) == address(0)) revert ZeroAddress();
        settings = settings_;
        ghostPass = ghostPass_;
        proofVerifier = proofVerifier_;
    }
}
