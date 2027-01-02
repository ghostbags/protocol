// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

contract GasProbe {
    function measure(address target, bytes calldata data)
        external
        returns (bool success, bytes memory returnData, uint256 gasUsed)
    {
        uint256 before = gasleft();
        (success, returnData) = target.call(data);
        gasUsed = before - gasleft();
    }
}
