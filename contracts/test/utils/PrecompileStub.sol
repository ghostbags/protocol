// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";
import {PrecompileVector} from "./PrecompileVectors.sol";

contract PrecompileStub {
    mapping(bytes32 inputHash => bool) private accepted;

    constructor(bytes32[] memory acceptedInputHashes) {
        for (uint256 i = 0; i < acceptedInputHashes.length; i++) {
            accepted[acceptedInputHashes[i]] = true;
        }
    }

    fallback(bytes calldata input) external payable returns (bytes memory) {
        return abi.encode(accepted[keccak256(input)] ? uint256(1) : uint256(0));
    }
}

library PrecompileStubs {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address internal constant ML_DSA_65 = 0x786C617965720000000000000000000000000100;
    address internal constant SLH_DSA_SHA2_128S = 0x786C617965720000000000000000000000000101;
    bytes32 internal constant VALID = bytes32(uint256(1));

    function install(PrecompileVector[] memory vectors) internal {
        etchStub(ML_DSA_65, acceptedInputHashes(vectors, ML_DSA_65));
        etchStub(SLH_DSA_SHA2_128S, acceptedInputHashes(vectors, SLH_DSA_SHA2_128S));
    }

    function acceptedInputHashes(PrecompileVector[] memory vectors, address precompile)
        private
        pure
        returns (bytes32[] memory hashes)
    {
        hashes = new bytes32[](countAccepted(vectors, precompile));
        uint256 next = 0;
        for (uint256 i = 0; i < vectors.length; i++) {
            if (isAccepted(vectors[i], precompile)) {
                hashes[next++] = keccak256(vectors[i].input);
            }
        }
    }

    function countAccepted(PrecompileVector[] memory vectors, address precompile) private pure returns (uint256 count) {
        for (uint256 i = 0; i < vectors.length; i++) {
            if (isAccepted(vectors[i], precompile)) {
                count++;
            }
        }
    }

    function isAccepted(PrecompileVector memory vector, address precompile) private pure returns (bool) {
        return vector.precompile == precompile && vector.output == VALID;
    }

    function etchStub(address precompile, bytes32[] memory hashes) private {
        VM.etch(precompile, bytes.concat(type(PrecompileStub).creationCode, abi.encode(hashes)));
        (bool success, bytes memory runtimeCode) = precompile.call("");
        require(success, "PrecompileStubs: constructor failed");
        VM.etch(precompile, runtimeCode);
    }
}
