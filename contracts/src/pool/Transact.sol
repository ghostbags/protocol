// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {KoalaBearDigest} from "../lib/KoalaBearDigest.sol";
import {ResultDigest, ResultKind} from "../lib/ResultDigest.sol";
import {SafeTransfer} from "../lib/SafeTransfer.sol";
import {ShieldQueue} from "./ShieldQueue.sol";
import {SignedResult, SignedResults} from "./SignedResults.sol";

uint8 constant PRIVATE_SEND = 0;

struct PrivateSendData {
    bytes[2] roots;
    bytes[2] nullifiers;
    bytes[2] commitments;
    address token;
    uint32 asset;
    uint256 fee;
    bytes32 memoHash;
    bytes[2] memos;
}

abstract contract Transact is ShieldQueue, SignedResults {
    mapping(bytes32 nullifierHash => bool) private spentNullifiers;

    error UnknownAction(uint8 action);
    error UnknownRoot(uint256 index);
    error InvalidNullifier(uint256 index);
    error SpentNullifier(uint256 index);
    error WrongAsset(address token, uint32 asset, uint32 expected);
    error WrongMemoHash(bytes32 memoHash, bytes32 expected);

    function transact(SignedResult calldata result, bytes calldata signatures) external {
        checkNonceAndOldRoot(result);
        uint8 action = abi.decode(result.publicData, (uint8));
        if (action != PRIVATE_SEND) revert UnknownAction(action);
        (, PrivateSendData memory data) = abi.decode(result.publicData, (uint8, PrivateSendData));
        checkRoots(data.roots);
        spend(data.nullifiers);
        checkAsset(data.token, data.asset);
        checkMemoHash(data.memoHash, data.memos);
        acceptSignatures(ResultKind.Transact, result, signatures);
        commitNotes(pairToArray(data.commitments), pairToArray(data.memos), result.newRoot);
        payNetworkFee(data.token, data.fee);
    }

    function nullifierSpent(bytes calldata nullifier) external view returns (bool) {
        return spentNullifiers[keccak256(nullifier)];
    }

    function privateSendMemoHash(bytes[2] memory memos) public view returns (bytes32) {
        bytes32 domain = ResultDigest.domain(block.chainid, address(this));
        return keccak256(abi.encodePacked(domain, keccak256(memos[0]), keccak256(memos[1])));
    }

    function checkRoots(bytes[2] memory roots) private view {
        for (uint256 i = 0; i < 2; i++) {
            if (!isRecentRootHash(keccak256(roots[i]))) revert UnknownRoot(i);
        }
    }

    function spend(bytes[2] memory nullifiers) private {
        for (uint256 i = 0; i < 2; i++) {
            if (!KoalaBearDigest.isCanonical(nullifiers[i])) revert InvalidNullifier(i);
            bytes32 nullifierHash = keccak256(nullifiers[i]);
            if (spentNullifiers[nullifierHash]) revert SpentNullifier(i);
            spentNullifiers[nullifierHash] = true;
        }
    }

    function checkAsset(address token, uint32 asset) private view {
        uint32 expected = settings.assetOf(token);
        if (expected == 0 || asset != expected) revert WrongAsset(token, asset, expected);
    }

    function checkMemoHash(bytes32 memoHash, bytes[2] memory memos) private view {
        bytes32 expected = privateSendMemoHash(memos);
        if (memoHash != expected) revert WrongMemoHash(memoHash, expected);
    }

    function payNetworkFee(address token, uint256 fee) private {
        if (fee == 0) return;
        totalValue -= fee;
        if (!SafeTransfer.transfer(token, msg.sender, fee)) revert TokenTransferFailed(token);
    }

    function pairToArray(bytes[2] memory pair) private pure returns (bytes[] memory items) {
        items = new bytes[](2);
        items[0] = pair[0];
        items[1] = pair[1];
    }
}
