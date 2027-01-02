// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

contract Sample {
    address public immutable deployer;

    constructor() {
        deployer = msg.sender;
    }
}
