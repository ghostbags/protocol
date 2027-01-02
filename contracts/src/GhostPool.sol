// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {GhostPass} from "./GhostPass.sol";
import {IProofVerifier} from "./IProofVerifier.sol";
import {PoolBase} from "./pool/PoolBase.sol";
import {IPoolSettings} from "./pool/PoolSettings.sol";
import {Screening} from "./pool/Screening.sol";
import {ShieldCommits} from "./pool/ShieldCommits.sol";
import {ShieldQueue} from "./pool/ShieldQueue.sol";
import {Transact} from "./pool/Transact.sol";

contract GhostPool is ShieldQueue, Screening, ShieldCommits, Transact {
    constructor(IPoolSettings settings_, GhostPass ghostPass_, IProofVerifier proofVerifier_)
        PoolBase(settings_, ghostPass_, proofVerifier_)
    {}
}
