// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

library SlhDsa {
    address internal constant PRECOMPILE = 0x786C617965720000000000000000000000000101;
    uint256 internal constant SIGNATURE_LENGTH = 7856;

    function verify(bytes32 publicKey, bytes32 message, bytes memory signature) internal view returns (bool) {
        if (signature.length != SIGNATURE_LENGTH) {
            return false;
        }
        (bool success, bytes memory output) = PRECOMPILE.staticcall(bytes.concat(publicKey, message, signature));
        return success && output.length == 32 && abi.decode(output, (uint256)) == 1;
    }
}
