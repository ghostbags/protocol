// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {MlDsa65} from "./lib/MlDsa65.sol";
import {ResultDigest} from "./lib/ResultDigest.sol";

struct AccountCall {
    address to;
    uint256 value;
    bytes data;
}

contract GhostAccount {
    bytes20 internal constant EXECUTE_TAG = "GhostBags.v1.execute";

    bytes32 public immutable publicKeyHash;
    uint256 public nonce;

    event Executed(uint256 indexed nonce, address indexed to, uint256 value, bytes32 dataHash);

    error WrongNonce(uint256 expected, uint256 given);
    error WrongPublicKey(bytes32 expected, bytes32 given);
    error InvalidSignature();
    error CallFailed(bytes returnData);

    constructor(bytes32 accountPublicKeyHash) {
        publicKeyHash = accountPublicKeyHash;
    }

    receive() external payable {}

    function executeDigest(AccountCall calldata call, uint256 callNonce) public view returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                EXECUTE_TAG,
                ResultDigest.domain(block.chainid, address(this)),
                call.to,
                call.value,
                keccak256(call.data),
                callNonce
            )
        );
    }

    function execute(AccountCall calldata call, uint256 callNonce, bytes calldata signature)
        external
        returns (bytes memory result)
    {
        if (callNonce != nonce) revert WrongNonce(nonce, callNonce);
        checkSignature(executeDigest(call, callNonce), signature);
        nonce = callNonce + 1;
        emit Executed(callNonce, call.to, call.value, keccak256(call.data));
        bool success;
        (success, result) = call.to.call{value: call.value}(call.data);
        if (!success) revert CallFailed(result);
    }

    function checkSignature(bytes32 digest, bytes calldata signature) private view {
        (bytes memory publicKey, bytes memory mlDsaSignature) = abi.decode(signature, (bytes, bytes));
        bytes32 givenHash = keccak256(publicKey);
        if (givenHash != publicKeyHash) revert WrongPublicKey(publicKeyHash, givenHash);
        if (!MlDsa65.verify(publicKey, mlDsaSignature, abi.encodePacked(digest))) revert InvalidSignature();
    }
}
