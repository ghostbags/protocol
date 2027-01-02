// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Script} from "forge-std/Script.sol";

abstract contract DeployScript is Script {
    uint256 internal constant LOCAL_CHAIN_ID = 31337;
    uint256 internal constant TESTNET_CHAIN_ID = 1952;
    uint256 internal constant MAINNET_CHAIN_ID = 196;

    error UnsupportedChain(uint256 chainId);

    modifier broadcastAsDeployer() {
        vm.startBroadcast(deployerKey());
        _;
        vm.stopBroadcast();
    }

    function deployed(string memory contractName) public view returns (address) {
        string memory file = string.concat("deployments/", vm.toString(block.chainid), "/", contractName, ".json");
        return vm.parseJsonAddress(vm.readFile(file), ".address");
    }

    function deployerKeyName() internal view returns (string memory) {
        if (block.chainid == LOCAL_CHAIN_ID) return "LOCAL_DEPLOYER_KEY";
        if (block.chainid == TESTNET_CHAIN_ID) return "TESTNET_DEPLOYER_KEY";
        if (block.chainid == MAINNET_CHAIN_ID) return "MAINNET_DEPLOYER_KEY";
        revert UnsupportedChain(block.chainid);
    }

    function deployerKey() internal view returns (uint256) {
        return vm.envUint(deployerKeyName());
    }

    function chainConfig(string memory folder) internal view returns (string memory json) {
        json = vm.readFile(string.concat("config/", folder, "/", vm.toString(block.chainid), ".json"));
    }
}
