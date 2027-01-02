// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {IERC20} from "../lib/IERC20.sol";
import {KoalaBearDigest} from "../lib/KoalaBearDigest.sol";
import {SafeTransfer} from "../lib/SafeTransfer.sol";
import {Fees} from "./Fees.sol";
import {PoolBase} from "./PoolBase.sol";
import {PoolSettings} from "./PoolSettings.sol";
import {ShieldMemo} from "./ShieldMemo.sol";

abstract contract ShieldQueue is PoolBase {
    enum ShieldStatus {
        None,
        Queued,
        Approved,
        Rejected,
        Refunded,
        Committed
    }

    struct Shield {
        address depositor;
        uint40 queuedAt;
        ShieldStatus status;
        uint16 protocolFeeBps;
        uint16 appFeeBps;
        address token;
        uint64 amount;
        uint32 asset;
        uint256 appId;
    }

    struct ShieldQuote {
        uint32 asset;
        uint16 protocolFeeBps;
        uint16 appFeeBps;
        uint256 protocolFee;
        uint256 appFee;
        uint256 netAmount;
    }

    uint256 public shieldCount;
    mapping(uint256 shieldId => Shield) internal shields;

    event ShieldQueued(
        uint256 indexed shieldId,
        address indexed depositor,
        address indexed token,
        uint256 amount,
        uint256 appId,
        ShieldQuote quote,
        bytes hiddenOwner,
        bytes memo
    );

    error ShieldsPaused();
    error TokenNotApproved(address token);
    error ShieldTooSmall(uint256 amount, uint256 minShield);
    error ShieldTooLarge(uint256 amount, uint256 maxShield);
    error PoolCapExceeded(uint256 totalValue, uint256 amount, uint256 poolCap);
    error AppFeeTooHigh(uint16 appFeeBps, uint16 maxAppFeeBps);
    error InvalidHiddenOwner();
    error InvalidMemoLength(uint256 length);
    error InvalidMemoFormat(bytes1 format);
    error TokenTransferFailed(address token);
    error TokenAmountMismatch(uint256 amount, uint256 received);
    error UnknownShield(uint256 shieldId);

    function shield(
        address token,
        uint256 amount,
        bytes calldata hiddenOwner,
        uint256 appId,
        uint16 maxAppFeeBps,
        bytes calldata memo
    ) external returns (uint256 shieldId) {
        ShieldQuote memory quote = quoteShield(token, amount, appId);
        if (quote.appFeeBps > maxAppFeeBps) revert AppFeeTooHigh(quote.appFeeBps, maxAppFeeBps);
        if (!KoalaBearDigest.isCanonical(hiddenOwner)) revert InvalidHiddenOwner();
        checkMemo(memo);

        uint256 balanceBefore = IERC20(token).balanceOf(address(this));
        shieldId = queue(token, amount, appId, quote);
        emit ShieldQueued(shieldId, msg.sender, token, amount, appId, quote, hiddenOwner, memo);
        takeTokens(token, amount, balanceBefore);
    }

    function quoteShield(address token, uint256 amount, uint256 appId) public view returns (ShieldQuote memory quote) {
        PoolSettings memory current = settings.poolSettings(token);
        if (current.shieldsPaused) revert ShieldsPaused();
        if (current.asset == 0) revert TokenNotApproved(token);
        if (amount < current.minShield) revert ShieldTooSmall(amount, current.minShield);
        if (amount > current.maxShield) revert ShieldTooLarge(amount, current.maxShield);
        if (totalValue + amount > current.poolCap) revert PoolCapExceeded(totalValue, amount, current.poolCap);

        quote.asset = current.asset;
        quote.protocolFeeBps = current.protocolFeeBps;
        quote.appFeeBps = appId == 0 ? 0 : ghostPass.app(appId).feeBps;
        quote.protocolFee = Fees.amountOf(amount, quote.protocolFeeBps);
        quote.appFee = Fees.amountOf(amount, quote.appFeeBps);
        quote.netAmount = amount - quote.protocolFee - quote.appFee;
    }

    function getShield(uint256 shieldId) external view returns (Shield memory) {
        return shields[requireShield(shieldId)];
    }

    function requireShield(uint256 shieldId) internal view returns (uint256) {
        if (shieldId == 0 || shieldId > shieldCount) revert UnknownShield(shieldId);
        return shieldId;
    }

    function checkMemo(bytes calldata memo) private pure {
        if (memo.length != ShieldMemo.TAGGED_LENGTH) revert InvalidMemoLength(memo.length);
        if (memo[0] != ShieldMemo.TAGGED_FORMAT) revert InvalidMemoFormat(memo[0]);
    }

    function queue(address token, uint256 amount, uint256 appId, ShieldQuote memory quote)
        private
        returns (uint256 shieldId)
    {
        shieldId = ++shieldCount;
        shields[shieldId] = Shield({
            depositor: msg.sender,
            queuedAt: uint40(block.timestamp),
            status: ShieldStatus.Queued,
            protocolFeeBps: quote.protocolFeeBps,
            appFeeBps: quote.appFeeBps,
            token: token,
            amount: uint64(amount),
            asset: quote.asset,
            appId: appId
        });
        totalValue += amount;
    }

    function takeTokens(address token, uint256 amount, uint256 balanceBefore) private {
        if (!SafeTransfer.transferFrom(token, msg.sender, address(this), amount)) revert TokenTransferFailed(token);
        uint256 received = IERC20(token).balanceOf(address(this)) - balanceBefore;
        if (received != amount) revert TokenAmountMismatch(amount, received);
    }
}
