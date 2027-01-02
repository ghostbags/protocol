// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {SafeTransfer} from "../lib/SafeTransfer.sol";
import {ShieldQueue} from "./ShieldQueue.sol";

abstract contract FeePayments is ShieldQueue {
    event AppFeePaid(uint256 indexed appId, address indexed token, address feeRecipient, uint256 amount);
    event ProtocolFeePaid(address indexed token, address feeRecipient, uint256 amount);

    struct FeeSplit {
        address token;
        uint256 appId;
        uint256 protocolFee;
        uint256 appFee;
        address protocolFeeRecipient;
        address appFeeRecipient;
    }

    function payFees(FeeSplit memory split) internal {
        if (split.protocolFee > 0) emit ProtocolFeePaid(split.token, split.protocolFeeRecipient, split.protocolFee);
        if (split.appFee > 0) emit AppFeePaid(split.appId, split.token, split.appFeeRecipient, split.appFee);
        if (split.protocolFee > 0) pay(split.token, split.protocolFeeRecipient, split.protocolFee);
        if (split.appFee > 0) pay(split.token, split.appFeeRecipient, split.appFee);
    }

    function pay(address token, address to, uint256 amount) internal {
        if (!SafeTransfer.transfer(token, to, amount)) revert TokenTransferFailed(token);
    }
}
