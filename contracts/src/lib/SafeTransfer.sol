// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {IERC20} from "./IERC20.sol";

library SafeTransfer {
    function transferFrom(address token, address from, address to, uint256 amount) internal returns (bool) {
        return succeeded(token, abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
    }

    function transfer(address token, address to, uint256 amount) internal returns (bool) {
        return succeeded(token, abi.encodeCall(IERC20.transfer, (to, amount)));
    }

    function succeeded(address token, bytes memory call) private returns (bool) {
        if (token.code.length == 0) return false;
        (bool ok, bytes memory returned) = token.call(call);
        return ok && (returned.length == 0 || (returned.length == 32 && abi.decode(returned, (bool))));
    }
}
