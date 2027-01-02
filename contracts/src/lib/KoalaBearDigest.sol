// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

library KoalaBearDigest {
    uint256 internal constant LENGTH = 48;
    uint256 internal constant WORDS = 12;
    uint256 internal constant PRIME = 2_130_706_433;

    function isCanonical(bytes calldata digest) internal pure returns (bool) {
        if (digest.length != LENGTH) return false;
        for (uint256 i = 0; i < WORDS; i++) {
            if (littleEndianWord(digest, i * 4) >= PRIME) return false;
        }
        return true;
    }

    function littleEndianWord(bytes calldata digest, uint256 offset) private pure returns (uint256) {
        return uint256(uint8(digest[offset])) | (uint256(uint8(digest[offset + 1])) << 8)
            | (uint256(uint8(digest[offset + 2])) << 16) | (uint256(uint8(digest[offset + 3])) << 24);
    }
}
