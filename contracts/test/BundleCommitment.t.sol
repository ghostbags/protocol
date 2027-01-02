// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {BundleCommitment} from "../src/lib/BundleCommitment.sol";
import {BundleCommitmentVector, BundleCommitmentVectors} from "./utils/BundleCommitmentVectors.sol";

contract BundleCommitmentCaller {
    function commitment(bytes calldata keyBundle) external pure returns (bytes32) {
        return BundleCommitment.commitment(keyBundle);
    }
}

contract BundleCommitmentTest is Test {
    BundleCommitmentCaller private caller;

    function setUp() public {
        caller = new BundleCommitmentCaller();
    }

    function test_MatchesEveryVectorCommitment() public view {
        BundleCommitmentVector[] memory vectors = BundleCommitmentVectors.read();
        assertEq(vectors.length, 3);
        for (uint256 i = 0; i < vectors.length; i++) {
            assertEq(caller.commitment(vectors[i].keyBundle), vectors[i].commitment, vectors[i].name);
        }
    }

    function test_CommitmentIsNotTheAddressHash() public view {
        BundleCommitmentVector[] memory vectors = BundleCommitmentVectors.read();
        for (uint256 i = 0; i < vectors.length; i++) {
            assertNotEq(vectors[i].commitment, vectors[i].addressHash, vectors[i].name);
        }
    }

    function testFuzz_OneChangedByteChangesTheCommitment(uint256 index, uint8 xor) public view {
        BundleCommitmentVector memory v = BundleCommitmentVectors.read()[0];
        index = bound(index, 1, v.keyBundle.length - 1);
        vm.assume(xor != 0);
        v.keyBundle[index] = v.keyBundle[index] ^ bytes1(xor);
        assertNotEq(caller.commitment(v.keyBundle), v.commitment);
    }

    function test_RevertsWhenTheBundleIsShort() public {
        bytes memory keyBundle = BundleCommitmentVectors.read()[0].keyBundle;
        assembly {
            mstore(keyBundle, 1264)
        }
        vm.expectRevert(abi.encodeWithSelector(BundleCommitment.InvalidKeyBundleLength.selector, 1264));
        caller.commitment(keyBundle);
    }

    function test_RevertsWhenTheBundleIsLong() public {
        bytes memory keyBundle = bytes.concat(BundleCommitmentVectors.read()[0].keyBundle, hex"00");
        vm.expectRevert(abi.encodeWithSelector(BundleCommitment.InvalidKeyBundleLength.selector, 1266));
        caller.commitment(keyBundle);
    }

    function test_RevertsWhenTheBundleIsEmpty() public {
        vm.expectRevert(abi.encodeWithSelector(BundleCommitment.InvalidKeyBundleLength.selector, 0));
        caller.commitment("");
    }

    function testFuzz_RevertsOnAnotherVersion(uint8 version) public {
        vm.assume(version != 1);
        bytes memory keyBundle = BundleCommitmentVectors.read()[0].keyBundle;
        keyBundle[0] = bytes1(version);
        vm.expectRevert(abi.encodeWithSelector(BundleCommitment.UnsupportedKeyBundleVersion.selector, version));
        caller.commitment(keyBundle);
    }
}
