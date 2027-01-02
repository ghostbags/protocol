// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {DeployScript} from "./DeployScript.sol";
import {GhostPass} from "../src/GhostPass.sol";
import {GhostPool} from "../src/GhostPool.sol";
import {IProofVerifier} from "../src/IProofVerifier.sol";
import {IPoolSettings} from "../src/pool/PoolSettings.sol";

contract DeployGhostPool is DeployScript {
    function run() external broadcastAsDeployer returns (GhostPool pool) {
        pool = new GhostPool(
            IPoolSettings(deployed("GhostAdmin")),
            GhostPass(deployed("GhostPass")),
            IProofVerifier(deployed("CommitteeVerifier"))
        );
    }
}
