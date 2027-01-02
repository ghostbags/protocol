// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {DeployScript} from "./DeployScript.sol";
import {GhostPass} from "../src/GhostPass.sol";
import {GhostPool} from "../src/GhostPool.sol";
import {IProofVerifier} from "../src/IProofVerifier.sol";
import {IERC20} from "../src/lib/IERC20.sol";
import {FixedPoolSettings} from "../src/pool/FixedPoolSettings.sol";

contract DeployGhostPool is DeployScript {
    uint64 public constant MIN_SHIELD = 100_000;
    uint64 public constant MAX_SHIELD = 100_000_000;
    uint64 public constant POOL_CAP = 5_000_000_000;
    uint16 public constant PROTOCOL_FEE_BPS = 10;
    uint8 public constant TOKEN_DECIMALS = 6;
    address public constant USDG = 0x4ae46a509F6b1D9056937BA4500cb143933D2dc8;
    address public constant USDT0 = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;

    error TokenDecimalsMismatch(address token, uint8 decimals);

    function run() external broadcastAsDeployer returns (GhostPool pool) {
        address[] memory tokens = approvedTokens();
        for (uint256 i = 0; i < tokens.length; i++) {
            uint8 decimals = IERC20(tokens[i]).decimals();
            if (decimals != TOKEN_DECIMALS) revert TokenDecimalsMismatch(tokens[i], decimals);
        }
        FixedPoolSettings settings =
            new FixedPoolSettings(tokens, MIN_SHIELD, MAX_SHIELD, POOL_CAP, PROTOCOL_FEE_BPS, false);
        pool = new GhostPool(settings, GhostPass(deployed("GhostPass")), IProofVerifier(deployed("CommitteeVerifier")));
    }

    function approvedTokens() public view returns (address[] memory tokens) {
        if (block.chainid == MAINNET_CHAIN_ID) {
            tokens = new address[](2);
            tokens[0] = USDG;
            tokens[1] = USDT0;
        } else {
            tokens = new address[](1);
            tokens[0] = deployed("TestToken");
        }
    }

    function deployed(string memory contractName) public view returns (address) {
        string memory file = string.concat("deployments/", vm.toString(block.chainid), "/", contractName, ".json");
        return vm.parseJsonAddress(vm.readFile(file), ".address");
    }
}
