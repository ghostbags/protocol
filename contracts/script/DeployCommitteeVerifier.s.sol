// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {DeployScript} from "./DeployScript.sol";
import {CommitteeVerifier} from "../src/CommitteeVerifier.sol";
import {ICommitteeKeys} from "../src/ICommitteeKeys.sol";

contract DeployCommitteeVerifier is DeployScript {
    function run() external broadcastAsDeployer returns (CommitteeVerifier verifier) {
        verifier = new CommitteeVerifier(ICommitteeKeys(deployed("GhostAdmin")));
    }
}
