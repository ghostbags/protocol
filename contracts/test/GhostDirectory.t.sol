// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {GhostDirectory} from "../src/GhostDirectory.sol";
import {BundleCommitment} from "../src/lib/BundleCommitment.sol";
import {BundleCommitmentVector, BundleCommitmentVectors} from "./utils/BundleCommitmentVectors.sol";

contract GhostDirectoryTest is Test {
    event BundleRegistered(bytes32 indexed commitment, bytes keyBundle);

    GhostDirectory private directory;
    BundleCommitmentVector[] private vectors;

    function setUp() public {
        directory = new GhostDirectory();
        BundleCommitmentVector[] memory read = BundleCommitmentVectors.read();
        for (uint256 i = 0; i < read.length; i++) {
            vectors.push(read[i]);
        }
    }

    function test_RegistersABundleAndEmitsIt() public {
        BundleCommitmentVector memory v = vectors[0];
        vm.roll(1234);

        vm.expectEmit(true, false, false, true, address(directory));
        emit BundleRegistered(v.commitment, v.keyBundle);
        bytes32 commitment = directory.registerBundle(v.keyBundle);

        assertEq(commitment, v.commitment);
        assertEq(directory.registeredBlock(v.commitment), 1234);
    }

    function test_AnUnknownBundleHasNoBlock() public view {
        assertEq(directory.registeredBlock(vectors[0].commitment), 0);
    }

    function test_EveryVectorBundleRegistersOnce() public {
        for (uint256 i = 0; i < vectors.length; i++) {
            directory.registerBundle(vectors[i].keyBundle);
            assertEq(directory.registeredBlock(vectors[i].commitment), block.number, vectors[i].name);
        }
    }

    function test_ASecondRegistrationOfTheSameAddressReverts() public {
        BundleCommitmentVector memory v = vectors[1];
        vm.roll(50);
        directory.registerBundle(v.keyBundle);
        vm.roll(51);

        vm.expectRevert(abi.encodeWithSelector(GhostDirectory.BundleAlreadyRegistered.selector, v.commitment, 50));
        directory.registerBundle(v.keyBundle);
    }

    function testFuzz_ASecondRegistrationFromAnySenderReverts(address first, address second) public {
        BundleCommitmentVector memory v = vectors[0];
        vm.prank(first);
        directory.registerBundle(v.keyBundle);

        vm.prank(second);
        vm.expectRevert(
            abi.encodeWithSelector(GhostDirectory.BundleAlreadyRegistered.selector, v.commitment, block.number)
        );
        directory.registerBundle(v.keyBundle);
    }

    function test_RevertsOnABundleOfTheWrongLength() public {
        bytes memory keyBundle = bytes.concat(vectors[0].keyBundle, hex"00");
        vm.expectRevert(abi.encodeWithSelector(BundleCommitment.InvalidKeyBundleLength.selector, 1266));
        directory.registerBundle(keyBundle);
    }

    function test_RevertsOnABundleOfAnotherVersion() public {
        bytes memory keyBundle = vectors[0].keyBundle;
        keyBundle[0] = bytes1(uint8(2));
        vm.expectRevert(abi.encodeWithSelector(BundleCommitment.UnsupportedKeyBundleVersion.selector, 2));
        directory.registerBundle(keyBundle);
    }

    function test_AFailedRegistrationStoresNothing() public {
        bytes memory keyBundle = bytes.concat(vectors[0].keyBundle, hex"00");
        vm.expectRevert();
        directory.registerBundle(keyBundle);
        assertEq(directory.registeredBlock(keccak256(keyBundle)), 0);
        directory.registerBundle(vectors[0].keyBundle);
    }
}
