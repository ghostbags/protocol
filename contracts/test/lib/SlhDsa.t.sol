// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {SlhDsa} from "../../src/lib/SlhDsa.sol";
import {PrecompileStubs} from "../utils/PrecompileStub.sol";
import {PrecompileVector, PrecompileVectors} from "../utils/PrecompileVectors.sol";

contract SlhDsaCaller {
    function verify(bytes32 publicKey, bytes32 message, bytes memory signature) external view returns (bool) {
        return SlhDsa.verify(publicKey, message, signature);
    }
}

contract SlhDsaFixedOutput {
    bytes private output;

    constructor(bytes memory output_) {
        output = output_;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        return output;
    }
}

contract SlhDsaReverting {
    fallback() external {
        revert("no");
    }
}

contract SlhDsaTest is Test {
    SlhDsaCaller private caller;
    bytes32 private publicKey;
    bytes32 private message;
    bytes private signature;

    function setUp() public {
        PrecompileVector[] memory vectors = PrecompileVectors.read();
        PrecompileStubs.install(vectors);
        caller = new SlhDsaCaller();
        for (uint256 i = 0; i < vectors.length; i++) {
            if (vectors[i].precompile == PrecompileStubs.SLH_DSA_SHA2_128S) {
                publicKey = bytes32(vectors[i].publicKey);
                message = bytes32(vectors[i].message);
                signature = vectors[i].signature;
            }
        }
    }

    function test_UsesTheXLayerSlhDsaPrecompile() public pure {
        assertEq(SlhDsa.PRECOMPILE, 0x786C617965720000000000000000000000000101);
        assertEq(SlhDsa.PRECOMPILE, PrecompileStubs.SLH_DSA_SHA2_128S);
        assertEq(SlhDsa.SIGNATURE_LENGTH, 7856);
    }

    function test_AcceptsAGoodSignature() public view {
        assertTrue(caller.verify(publicKey, message, signature));
    }

    function test_RefusesAChangedByte() public view {
        assertFalse(caller.verify(publicKey, message ^ bytes32(uint256(1)), signature));
        assertFalse(caller.verify(publicKey ^ bytes32(uint256(1) << 255), message, signature));
        assertFalse(caller.verify(publicKey, message, flipped(signature, 0)));
        assertFalse(caller.verify(publicKey, message, flipped(signature, 7855)));
    }

    function test_RefusesASignatureOfTheWrongLengthWithoutAskingThePrecompile() public {
        vm.mockCall(SlhDsa.PRECOMPILE, new bytes(0), abi.encode(uint256(1)));
        assertTrue(caller.verify(publicKey, message, signature));
        assertFalse(caller.verify(publicKey, message, new bytes(7855)));
        assertFalse(caller.verify(publicKey, message, new bytes(7857)));
        assertFalse(caller.verify(publicKey, message, ""));
    }

    function test_SendsKeyMessageAndSignatureInThatOrder() public {
        vm.expectCall(SlhDsa.PRECOMPILE, bytes.concat(publicKey, message, signature));
        caller.verify(publicKey, message, signature);
    }

    function test_RefusesAnOutputThatIsNotTheWordOne() public {
        assertOutputRefused(abi.encode(uint256(2)));
        assertOutputRefused(abi.encode(uint256(0)));
        assertOutputRefused(abi.encode(uint256(1), uint256(1)));
        assertOutputRefused(hex"01");
        assertOutputRefused("");
    }

    function test_RefusesWhenThePrecompileCallFailsOrIsMissing() public {
        vm.etch(SlhDsa.PRECOMPILE, type(SlhDsaReverting).runtimeCode);
        assertFalse(caller.verify(publicKey, message, signature));
        vm.etch(SlhDsa.PRECOMPILE, "");
        assertFalse(caller.verify(publicKey, message, signature));
    }

    function assertOutputRefused(bytes memory output) private {
        deployCodeTo("SlhDsa.t.sol:SlhDsaFixedOutput", abi.encode(output), SlhDsa.PRECOMPILE);
        assertFalse(caller.verify(publicKey, message, signature));
    }

    function flipped(bytes memory input, uint256 index) private pure returns (bytes memory changed) {
        changed = bytes.concat(input);
        changed[index] = changed[index] ^ 0x01;
    }
}
