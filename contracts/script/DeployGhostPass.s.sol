// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {DeployScript} from "./DeployScript.sol";
import {GhostPass} from "../src/GhostPass.sol";

contract DeployGhostPass is DeployScript {
    function run() external broadcastAsDeployer returns (GhostPass pass) {
        pass = new GhostPass();
    }
}
