// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {MlDsa65} from "../../src/lib/MlDsa65.sol";
import {PrecompileStubs} from "../utils/PrecompileStub.sol";
import {PrecompileVector, PrecompileVectors} from "../utils/PrecompileVectors.sol";

contract MlDsa65Caller {
    function verify(bytes memory publicKey, bytes memory signature, bytes memory message) external view returns (bool) {
        return MlDsa65.verify(publicKey, signature, message);
    }
}

contract FixedOutput {
    bytes private output;

    constructor(bytes memory output_) {
        output = output_;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        return output;
    }
}

contract Reverting {
    fallback() external {
        revert("no");
    }
}

contract MlDsa65Test is Test {
    MlDsa65Caller private caller;
    PrecompileVector private vector;

    function setUp() public {
        PrecompileVector[] memory vectors = PrecompileVectors.read();
        PrecompileStubs.install(vectors);
        caller = new MlDsa65Caller();
        for (uint256 i = 0; i < vectors.length; i++) {
            if (vectors[i].precompile == PrecompileStubs.ML_DSA_65) {
                vector = vectors[i];
            }
        }
    }

    function test_UsesTheXLayerMlDsa65Precompile() public pure {
        assertEq(MlDsa65.PRECOMPILE, 0x786C617965720000000000000000000000000100);
        assertEq(MlDsa65.PUBLIC_KEY_LENGTH, 1952);
        assertEq(MlDsa65.SIGNATURE_LENGTH, 3309);
        assertEq(MlDsa65.PRECOMPILE, PrecompileStubs.ML_DSA_65);
    }

    function test_AcceptsAGoodSignature() public view {
        assertTrue(caller.verify(vector.publicKey, vector.signature, vector.message));
    }

    function test_RefusesAChangedByte() public view {
        assertFalse(caller.verify(vector.publicKey, vector.signature, flipped(vector.message, 0)));
        assertFalse(caller.verify(vector.publicKey, flipped(vector.signature, 100), vector.message));
        assertFalse(caller.verify(flipped(vector.publicKey, 1951), vector.signature, vector.message));
    }

    function test_RefusesAKeyOrSignatureOfTheWrongLength() public view {
        bytes memory longKey = bytes.concat(vector.publicKey, hex"00");
        bytes memory shortSignature = slice(vector.signature, vector.signature.length - 1);
        assertFalse(caller.verify(longKey, shortSignature, vector.message));
        assertFalse(caller.verify(longKey, vector.signature, vector.message));
        assertFalse(caller.verify(vector.publicKey, shortSignature, vector.message));
        assertFalse(caller.verify("", "", vector.message));
    }

    function test_RefusesAKeyOrSignatureOfTheWrongLengthWithoutAskingThePrecompile() public {
        vm.mockCall(MlDsa65.PRECOMPILE, new bytes(0), abi.encode(uint256(1)));
        assertTrue(caller.verify(vector.publicKey, vector.signature, vector.message));
        assertFalse(caller.verify(new bytes(1951), vector.signature, vector.message));
        assertFalse(caller.verify(vector.publicKey, new bytes(3308), vector.message));
    }

    function test_SendsKeySignatureAndMessageInThatOrder() public {
        vm.expectCall(MlDsa65.PRECOMPILE, bytes.concat(vector.publicKey, vector.signature, vector.message));
        caller.verify(vector.publicKey, vector.signature, vector.message);
    }

    function test_RefusesAnOutputThatIsNotTheWordOne() public {
        assertOutputRefused(abi.encode(uint256(2)));
        assertOutputRefused(abi.encode(uint256(0)));
        assertOutputRefused(abi.encode(uint256(1), uint256(1)));
        assertOutputRefused(hex"01");
        assertOutputRefused("");
    }

    function test_RefusesWhenThePrecompileCallFails() public {
        vm.etch(MlDsa65.PRECOMPILE, type(Reverting).runtimeCode);
        assertFalse(caller.verify(vector.publicKey, vector.signature, vector.message));
    }

    function test_RefusesWhenThePrecompileIsMissing() public {
        vm.etch(MlDsa65.PRECOMPILE, "");
        assertFalse(caller.verify(vector.publicKey, vector.signature, vector.message));
    }

    function assertOutputRefused(bytes memory output) private {
        deployCodeTo("MlDsa65.t.sol:FixedOutput", abi.encode(output), MlDsa65.PRECOMPILE);
        assertFalse(caller.verify(vector.publicKey, vector.signature, vector.message));
    }

    function flipped(bytes memory input, uint256 index) private pure returns (bytes memory changed) {
        changed = bytes.concat(input);
        changed[index] = changed[index] ^ 0x01;
    }

    function slice(bytes memory input, uint256 length) private pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i = 0; i < length; i++) {
            out[i] = input[i];
        }
    }
}
