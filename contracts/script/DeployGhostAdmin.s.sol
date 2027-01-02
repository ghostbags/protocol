// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {DeployScript} from "./DeployScript.sol";
import {AdminSettings, GhostAdmin} from "../src/GhostAdmin.sol";
import {IERC20} from "../src/lib/IERC20.sol";

contract DeployGhostAdmin is DeployScript {
    uint64 public constant MIN_SHIELD = 100_000;
    uint64 public constant MAX_SHIELD = 100_000_000;
    uint64 public constant POOL_CAP = 5_000_000_000;
    uint16 public constant PROTOCOL_FEE_BPS = 10;
    uint8 public constant TOKEN_DECIMALS = 6;
    uint32 public constant REFUND_DELAY = 24 hours;
    address public constant USDG = 0x4ae46a509F6b1D9056937BA4500cb143933D2dc8;
    address public constant USDT0 = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;

    error TokenDecimalsMismatch(address token, uint8 decimals);
    error AdminConfigMismatch();
    error CommitteeConfigMismatch(uint256 node);
    error ScreenerConfigMismatch();
    error FeesConfigMismatch();

    function run() external broadcastAsDeployer returns (GhostAdmin admin) {
        admin = new GhostAdmin(adminPublicKey(), initialSettings());
    }

    function initialSettings() public view returns (AdminSettings memory settings) {
        settings.tokens = approvedTokens();
        for (uint256 i = 0; i < settings.tokens.length; i++) {
            uint8 decimals = IERC20(settings.tokens[i]).decimals();
            if (decimals != TOKEN_DECIMALS) revert TokenDecimalsMismatch(settings.tokens[i], decimals);
        }
        settings.minShield = MIN_SHIELD;
        settings.maxShield = MAX_SHIELD;
        settings.poolCap = POOL_CAP;
        settings.protocolFeeBps = PROTOCOL_FEE_BPS;
        settings.committeeKeyHashes = committeeKeyHashes();
        settings.screenerKeyHash = screenerKeyHash();
        settings.refundDelay = REFUND_DELAY;
        settings.protocolFeeRecipient = protocolFeeRecipient();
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

    function protocolFeeRecipient() public view returns (address recipient) {
        string memory json = chainConfig("fees");
        recipient = vm.parseJsonAddress(json, ".protocolFeeRecipient");
        if (vm.parseJsonUint(json, ".chainId") != block.chainid || recipient == address(0)) {
            revert FeesConfigMismatch();
        }
    }

    function adminPublicKey() public view returns (bytes32) {
        string memory json = chainConfig("admin");
        bytes memory publicKey = vm.parseJsonBytes(json, ".publicKey");
        if (vm.parseJsonUint(json, ".chainId") != block.chainid || publicKey.length != 32) {
            revert AdminConfigMismatch();
        }
        return bytes32(publicKey);
    }

    function committeeKeyHashes() public view returns (bytes32[3] memory keyHashes) {
        string memory json = chainConfig("committee");
        if (vm.parseJsonUint(json, ".chainId") != block.chainid) {
            revert CommitteeConfigMismatch(0);
        }
        for (uint256 node = 1; node <= 3; node++) {
            string memory path = string.concat(".nodes[", vm.toString(node - 1), "]");
            bytes32 keyHash = keccak256(vm.parseJsonBytes(json, string.concat(path, ".publicKey")));
            bool matches = vm.parseJsonUint(json, string.concat(path, ".node")) == node
                && vm.parseJsonBytes32(json, string.concat(path, ".keyHash")) == keyHash;
            if (!matches) {
                revert CommitteeConfigMismatch(node);
            }
            keyHashes[node - 1] = keyHash;
        }
    }

    function screenerKeyHash() public view returns (bytes32 keyHash) {
        string memory json = chainConfig("screener");
        keyHash = keccak256(vm.parseJsonBytes(json, ".publicKey"));
        bool matches =
            vm.parseJsonUint(json, ".chainId") == block.chainid && vm.parseJsonBytes32(json, ".keyHash") == keyHash;
        if (!matches) {
            revert ScreenerConfigMismatch();
        }
    }
}
