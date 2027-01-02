// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {GhostPass} from "../GhostPass.sol";
import {KoalaBearDigest} from "../lib/KoalaBearDigest.sol";
import {ResultDigest, ResultKind} from "../lib/ResultDigest.sol";
import {FeePayments} from "./FeePayments.sol";
import {Fees} from "./Fees.sol";
import {SignedResult, SignedResults} from "./SignedResults.sol";

uint8 constant PRIVATE_SEND = 0;
uint8 constant UNSHIELD = 1;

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

struct UnshieldData {
    bytes root;
    bytes nullifier;
    uint256 amount;
    uint256 fee;
    address token;
    uint32 asset;
    bytes changeCommitment;
    address recipient;
    uint256 appId;
    uint16 maxAppFeeBps;
    bytes32 memoHash;
    bytes changeMemo;
}

struct UnshieldQuote {
    uint16 protocolFeeBps;
    uint16 appFeeBps;
    uint256 protocolFee;
    uint256 appFee;
    uint256 netAmount;
    address protocolFeeRecipient;
    address appFeeRecipient;
}

abstract contract Transact is FeePayments, SignedResults {
    bytes21 internal constant UNSHIELD_TAG = "GhostBags.v1.unshield";

    mapping(bytes32 nullifierHash => bool) private spentNullifiers;

    event Unshielded(
        bytes32 indexed nullifierHash,
        address indexed recipient,
        address indexed token,
        uint256 amount,
        uint256 netAmount
    );

    error UnknownAction(uint8 action);
    error UnknownRoot(uint256 index);
    error InvalidNullifier(uint256 index);
    error SpentNullifier(uint256 index);
    error WrongAsset(address token, uint32 asset, uint32 expected);
    error WrongMemoHash(bytes32 memoHash, bytes32 expected);
    error WrongNewRoot();
    error UnexpectedChangeMemo();

    function transact(SignedResult calldata result, bytes calldata signatures) external {
        checkNonceAndOldRoot(result);
        uint8 action = abi.decode(result.publicData, (uint8));
        if (action == PRIVATE_SEND) return privateSend(result, signatures);
        if (action == UNSHIELD) return unshield(result, signatures);
        revert UnknownAction(action);
    }

    function nullifierSpent(bytes calldata nullifier) external view returns (bool) {
        return spentNullifiers[keccak256(nullifier)];
    }

    function privateSendMemoHash(bytes[2] memory memos) public view returns (bytes32) {
        bytes32 domain = ResultDigest.domain(block.chainid, address(this));
        return keccak256(abi.encodePacked(domain, keccak256(memos[0]), keccak256(memos[1])));
    }

    function unshieldMemoHash(uint256 appId, uint16 maxAppFeeBps, address token, bytes memory changeMemo)
        public
        view
        returns (bytes32)
    {
        bytes32 domain = ResultDigest.domain(block.chainid, address(this));
        return keccak256(abi.encodePacked(UNSHIELD_TAG, domain, appId, maxAppFeeBps, token, keccak256(changeMemo)));
    }

    function quoteUnshield(address token, uint256 amount, uint256 appId)
        public
        view
        returns (UnshieldQuote memory quote)
    {
        quote.protocolFeeBps = settings.poolSettings(token).protocolFeeBps;
        quote.protocolFeeRecipient = settings.screeningSettings().protocolFeeRecipient;
        if (appId != 0) {
            GhostPass.App memory app = ghostPass.app(appId);
            quote.appFeeBps = app.feeBps;
            quote.appFeeRecipient = app.feeRecipient;
        }
        quote.protocolFee = Fees.amountOf(amount, quote.protocolFeeBps);
        quote.appFee = Fees.amountOf(amount, quote.appFeeBps);
        quote.netAmount = amount - quote.protocolFee - quote.appFee;
    }

    function privateSend(SignedResult calldata result, bytes calldata signatures) private {
        (, PrivateSendData memory data) = abi.decode(result.publicData, (uint8, PrivateSendData));
        checkRoot(data.roots[0], 0);
        checkRoot(data.roots[1], 1);
        spend(data.nullifiers[0], 0);
        spend(data.nullifiers[1], 1);
        checkAsset(data.token, data.asset);
        checkMemoHash(data.memoHash, privateSendMemoHash(data.memos));
        acceptSignatures(ResultKind.Transact, result, signatures);
        commitNotes(pairToArray(data.commitments), pairToArray(data.memos), result.newRoot);
        payNetworkFee(data.token, data.fee);
    }

    function unshield(SignedResult calldata result, bytes calldata signatures) private {
        (, UnshieldData memory data) = abi.decode(result.publicData, (uint8, UnshieldData));
        checkRoot(data.root, 0);
        spend(data.nullifier, 0);
        checkAsset(data.token, data.asset);
        checkMemoHash(data.memoHash, unshieldMemoHash(data.appId, data.maxAppFeeBps, data.token, data.changeMemo));
        checkChange(data, result);
        UnshieldQuote memory quote = quoteUnshield(data.token, data.amount, data.appId);
        if (quote.appFeeBps > data.maxAppFeeBps) revert AppFeeTooHigh(quote.appFeeBps, data.maxAppFeeBps);
        acceptSignatures(ResultKind.Transact, result, signatures);
        if (data.changeCommitment.length != 0) {
            commitNotes(singleton(data.changeCommitment), singleton(data.changeMemo), result.newRoot);
        }
        totalValue -= data.amount + data.fee;
        emit Unshielded(keccak256(data.nullifier), data.recipient, data.token, data.amount, quote.netAmount);
        payUnshield(data, quote);
    }

    function payUnshield(UnshieldData memory data, UnshieldQuote memory quote) private {
        payFees(
            FeeSplit({
                token: data.token,
                appId: data.appId,
                protocolFee: quote.protocolFee,
                appFee: quote.appFee,
                protocolFeeRecipient: quote.protocolFeeRecipient,
                appFeeRecipient: quote.appFeeRecipient
            })
        );
        if (quote.netAmount > 0) pay(data.token, data.recipient, quote.netAmount);
        if (data.fee > 0) pay(data.token, msg.sender, data.fee);
    }

    function checkChange(UnshieldData memory data, SignedResult calldata result) private pure {
        if (data.changeCommitment.length != 0) return;
        if (data.changeMemo.length != 0) revert UnexpectedChangeMemo();
        if (keccak256(result.newRoot) != keccak256(result.oldRoot)) revert WrongNewRoot();
    }

    function checkRoot(bytes memory proofRoot, uint256 index) private view {
        if (!isRecentRootHash(keccak256(proofRoot))) revert UnknownRoot(index);
    }

    function spend(bytes memory nullifier, uint256 index) private {
        if (!KoalaBearDigest.isCanonical(nullifier)) revert InvalidNullifier(index);
        bytes32 nullifierHash = keccak256(nullifier);
        if (spentNullifiers[nullifierHash]) revert SpentNullifier(index);
        spentNullifiers[nullifierHash] = true;
    }

    function checkAsset(address token, uint32 asset) private view {
        uint32 expected = settings.assetOf(token);
        if (expected == 0 || asset != expected) revert WrongAsset(token, asset, expected);
    }

    function checkMemoHash(bytes32 memoHash, bytes32 expected) private pure {
        if (memoHash != expected) revert WrongMemoHash(memoHash, expected);
    }

    function payNetworkFee(address token, uint256 fee) private {
        if (fee == 0) return;
        totalValue -= fee;
        pay(token, msg.sender, fee);
    }

    function pairToArray(bytes[2] memory pair) private pure returns (bytes[] memory items) {
        items = new bytes[](2);
        items[0] = pair[0];
        items[1] = pair[1];
    }

    function singleton(bytes memory item) private pure returns (bytes[] memory items) {
        items = new bytes[](1);
        items[0] = item;
    }
}
