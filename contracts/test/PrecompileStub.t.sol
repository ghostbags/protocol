// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {PrecompileStubs} from "./utils/PrecompileStub.sol";
import {PrecompileVector, PrecompileVectors} from "./utils/PrecompileVectors.sol";

contract PrecompileStubTest is Test {
    bytes private constant VALID = abi.encode(uint256(1));
    bytes private constant INVALID = abi.encode(uint256(0));

    function setUp() public {
        PrecompileStubs.install(PrecompileVectors.read());
    }

    function test_ReturnsOneForEachVectorSignature() public view {
        PrecompileVector[] memory vectors = PrecompileVectors.read();
        assertEq(vectors.length, 2);
        for (uint256 i = 0; i < vectors.length; i++) {
            bytes memory output = callPrecompile(vectors[i].precompile, vectors[i].input);
            assertEq(output, VALID, vectors[i].name);
            assertEq(bytes32(output), vectors[i].output, vectors[i].name);
        }
    }

    function test_ReturnsZeroForAChangedByte() public view {
        PrecompileVector[] memory vectors = PrecompileVectors.read();
        for (uint256 i = 0; i < vectors.length; i++) {
            uint256 length = vectors[i].input.length;
            assertEq(callPrecompile(vectors[i].precompile, withFlippedByte(vectors[i].input, 0)), INVALID);
            assertEq(callPrecompile(vectors[i].precompile, withFlippedByte(vectors[i].input, length / 2)), INVALID);
            assertEq(callPrecompile(vectors[i].precompile, withFlippedByte(vectors[i].input, length - 1)), INVALID);
        }
    }

    function test_ReturnsZeroForInputThatIsNotInTheVectors() public view {
        PrecompileVector[] memory vectors = PrecompileVectors.read();
        for (uint256 i = 0; i < vectors.length; i++) {
            assertEq(callPrecompile(vectors[i].precompile, ""), INVALID);
            assertEq(callPrecompile(vectors[i].precompile, bytes.concat(vectors[i].input, hex"00")), INVALID);
            address other = vectors[i].precompile == PrecompileStubs.ML_DSA_65
                ? PrecompileStubs.SLH_DSA_SHA2_128S
                : PrecompileStubs.ML_DSA_65;
            assertEq(callPrecompile(other, vectors[i].input), INVALID);
        }
    }

    function test_DoesNotRevertWhenCalledWithValue() public {
        PrecompileVector[] memory vectors = PrecompileVectors.read();
        (bool success, bytes memory output) = vectors[0].precompile.call{value: 1}(vectors[0].input);
        assertTrue(success);
        assertEq(output, VALID);
    }

    function test_VectorInputIsThePrecompileEncoding() public view {
        PrecompileVector[] memory vectors = PrecompileVectors.read();
        for (uint256 i = 0; i < vectors.length; i++) {
            PrecompileVector memory vector = vectors[i];
            bytes memory expected = vector.precompile == PrecompileStubs.ML_DSA_65
                ? bytes.concat(vector.publicKey, vector.signature, vector.message)
                : bytes.concat(vector.publicKey, vector.message, vector.signature);
            assertEq(vector.input, expected, vector.name);
        }
    }

    function callPrecompile(address precompile, bytes memory input) private view returns (bytes memory) {
        (bool success, bytes memory output) = precompile.staticcall(input);
        assertTrue(success);
        return output;
    }

    function withFlippedByte(bytes memory input, uint256 index) private pure returns (bytes memory changed) {
        changed = bytes.concat(input);
        changed[index] = changed[index] ^ 0x01;
    }
}
