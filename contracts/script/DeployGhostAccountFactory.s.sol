// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {DeployScript} from "./DeployScript.sol";
import {GhostAccountFactory} from "../src/GhostAccountFactory.sol";

contract DeployGhostAccountFactory is DeployScript {
    function run() external broadcastAsDeployer returns (GhostAccountFactory factory) {
        factory = new GhostAccountFactory();
    }
}
