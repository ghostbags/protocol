// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {DeployScript} from "./DeployScript.sol";
import {Sample} from "../src/Sample.sol";

contract DeploySample is DeployScript {
    function run() external broadcastAsDeployer returns (Sample sample) {
        sample = new Sample();
    }
}
