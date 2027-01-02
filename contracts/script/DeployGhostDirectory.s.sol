// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {DeployScript} from "./DeployScript.sol";
import {GhostDirectory} from "../src/GhostDirectory.sol";

contract DeployGhostDirectory is DeployScript {
    function run() external broadcastAsDeployer returns (GhostDirectory directory) {
        directory = new GhostDirectory();
    }
}
