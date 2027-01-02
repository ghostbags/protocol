// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

library Fees {
    uint256 internal constant BPS = 10_000;

    function amountOf(uint256 amount, uint16 feeBps) internal pure returns (uint256) {
        return amount * feeBps / BPS;
    }
}
