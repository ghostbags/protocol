// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

library MlDsa65 {
    address internal constant PRECOMPILE = 0x786C617965720000000000000000000000000100;
    uint256 internal constant PUBLIC_KEY_LENGTH = 1952;
    uint256 internal constant SIGNATURE_LENGTH = 3309;

    function verify(bytes memory publicKey, bytes memory signature, bytes memory message) internal view returns (bool) {
        if (publicKey.length != PUBLIC_KEY_LENGTH || signature.length != SIGNATURE_LENGTH) {
            return false;
        }
        (bool success, bytes memory output) = PRECOMPILE.staticcall(bytes.concat(publicKey, signature, message));
        return success && output.length == 32 && abi.decode(output, (uint256)) == 1;
    }
}
