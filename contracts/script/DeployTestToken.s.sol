// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {DeployScript} from "./DeployScript.sol";
import {TestToken} from "../src/testnet/TestToken.sol";

contract DeployTestToken is DeployScript {
    function run() external broadcastAsDeployer returns (TestToken token) {
        if (block.chainid == MAINNET_CHAIN_ID) revert UnsupportedChain(block.chainid);
        token = new TestToken();
    }
}
