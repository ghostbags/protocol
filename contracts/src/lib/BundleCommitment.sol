// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

library BundleCommitment {
    uint256 internal constant LENGTH = 1265;
    uint8 internal constant VERSION = 1;

    error InvalidKeyBundleLength(uint256 length);
    error UnsupportedKeyBundleVersion(uint8 version);

    function commitment(bytes calldata keyBundle) internal pure returns (bytes32) {
        if (keyBundle.length != LENGTH) {
            revert InvalidKeyBundleLength(keyBundle.length);
        }
        if (uint8(keyBundle[0]) != VERSION) {
            revert UnsupportedKeyBundleVersion(uint8(keyBundle[0]));
        }
        return keccak256(keyBundle);
    }
}
