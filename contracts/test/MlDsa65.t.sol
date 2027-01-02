// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {MlDsa65} from "../src/lib/MlDsa65.sol";
import {PrecompileStubs} from "./utils/PrecompileStub.sol";
import {PrecompileVector, PrecompileVectors} from "./utils/PrecompileVectors.sol";

contract MlDsa65Test is Test {
    bytes private constant ANY_INPUT = "";

    PrecompileVector private vector;

    function setUp() public {
        PrecompileVector[] memory vectors = PrecompileVectors.read();
        PrecompileStubs.install(vectors);
        vector = vectors[0];
    }

    function test_UsesTheXLayerPrecompileAddress() public pure {
        assertEq(MlDsa65.PRECOMPILE, 0x786C617965720000000000000000000000000100);
        assertEq(MlDsa65.PRECOMPILE, PrecompileStubs.ML_DSA_65);
    }

    function test_AcceptsTheVectorSignature() public view {
        assertEq(vector.precompile, MlDsa65.PRECOMPILE);
        assertTrue(MlDsa65.verify(vector.publicKey, vector.signature, vector.message));
    }

    function test_RejectsAChangedByteInTheKeyTheSignatureOrTheMessage() public view {
        assertFalse(MlDsa65.verify(flipped(vector.publicKey, 0), vector.signature, vector.message));
        assertFalse(MlDsa65.verify(vector.publicKey, flipped(vector.signature, 100), vector.message));
        assertFalse(MlDsa65.verify(vector.publicKey, vector.signature, flipped(vector.message, 31)));
    }

    function test_RejectsAKeyOrSignatureOfTheWrongLengthWithoutAskingThePrecompile() public {
        vm.mockCall(MlDsa65.PRECOMPILE, ANY_INPUT, abi.encode(uint256(1)));
        assertTrue(MlDsa65.verify(vector.publicKey, vector.signature, vector.message));

        assertFalse(MlDsa65.verify(bytes.concat(vector.publicKey, hex"00"), vector.signature, vector.message));
        assertFalse(MlDsa65.verify(new bytes(1951), vector.signature, vector.message));
        assertFalse(MlDsa65.verify(vector.publicKey, bytes.concat(vector.signature, hex"00"), vector.message));
        assertFalse(MlDsa65.verify(vector.publicKey, new bytes(3308), vector.message));
    }

    function test_SendsKeySignatureAndMessageInThatOrder() public {
        vm.expectCall(MlDsa65.PRECOMPILE, bytes.concat(vector.publicKey, vector.signature, vector.message));
        MlDsa65.verify(vector.publicKey, vector.signature, vector.message);
    }

    function test_RejectsAnyOutputOtherThanTheWordOne() public {
        mockOutput(abi.encode(uint256(2)));
        assertFalse(MlDsa65.verify(vector.publicKey, vector.signature, vector.message));

        mockOutput(abi.encode(uint256(1), uint256(1)));
        assertFalse(MlDsa65.verify(vector.publicKey, vector.signature, vector.message));

        mockOutput(hex"01");
        assertFalse(MlDsa65.verify(vector.publicKey, vector.signature, vector.message));
    }

    function test_RejectsWhenThePrecompileFailsOrIsMissing() public {
        vm.mockCallRevert(MlDsa65.PRECOMPILE, ANY_INPUT, abi.encode(uint256(1)));
        assertFalse(MlDsa65.verify(vector.publicKey, vector.signature, vector.message));

        vm.clearMockedCalls();
        vm.etch(MlDsa65.PRECOMPILE, "");
        assertFalse(MlDsa65.verify(vector.publicKey, vector.signature, vector.message));
    }

    function mockOutput(bytes memory output) private {
        vm.mockCall(MlDsa65.PRECOMPILE, ANY_INPUT, output);
    }

    function flipped(bytes memory data, uint256 index) private pure returns (bytes memory copy) {
        copy = bytes.concat(data);
        copy[index] = copy[index] ^ 0x01;
    }
}
