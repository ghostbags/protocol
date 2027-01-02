// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {IPoolSettings, PoolSettings, ScreeningSettings} from "../../src/pool/PoolSettings.sol";

contract ChangeablePoolSettings is IPoolSettings {
    PoolSettings private current;
    address private immutable token;

    constructor(address token_, PoolSettings memory initial) {
        token = token_;
        current = initial;
    }

    function change(PoolSettings memory next) external {
        current = next;
    }

    function poolSettings(address candidate) external view returns (PoolSettings memory settings) {
        if (candidate == token) settings = current;
    }

    function screeningSettings() external pure returns (ScreeningSettings memory) {
        return ScreeningSettings({
            screenerKeyHash: keccak256("screener"), refundDelay: 24 hours, protocolFeeRecipient: address(0xfee)
        });
    }
}
