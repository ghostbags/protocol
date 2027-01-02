// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {MlDsa65} from "../lib/MlDsa65.sol";
import {ResultDigest} from "../lib/ResultDigest.sol";
import {FeePayments} from "./FeePayments.sol";
import {Fees} from "./Fees.sol";
import {ScreeningSettings} from "./PoolSettings.sol";

abstract contract Screening is FeePayments {
    enum Decision {
        None,
        Approve,
        Reject
    }

    bytes19 internal constant SCREENING_TAG = "GhostBags.v1.screen";

    event ShieldApproved(uint256 indexed shieldId);
    event ShieldRejected(uint256 indexed shieldId);
    event ShieldRefunded(uint256 indexed shieldId, address indexed depositor, address indexed token, uint256 amount);

    error EmptyBatch();
    error MixedBatch(uint256 shieldId);
    error WrongScreenerKey(bytes32 keyHash);
    error InvalidScreenerSignature();
    error ShieldNotQueued(uint256 shieldId, ShieldStatus status);
    error NotDepositor(uint256 shieldId, address caller);
    error RefundNotAvailable(uint256 shieldId, uint256 availableAt);
    error ShieldNotRefundable(uint256 shieldId, ShieldStatus status);

    function approve(uint256[] calldata batch, bytes calldata signature) external {
        ScreeningSettings memory screening = checkBatch(Decision.Approve, batch, signature);
        Shield storage first = shields[requireShield(batch[0])];
        address token = first.token;
        uint256 appId = first.appId;
        uint256 protocolFees = 0;
        uint256 appFees = 0;
        for (uint256 i = 0; i < batch.length; i++) {
            Shield storage approved = takeQueued(batch[i], ShieldStatus.Approved);
            if (approved.token != token || approved.appId != appId) revert MixedBatch(batch[i]);
            protocolFees += Fees.amountOf(approved.amount, approved.protocolFeeBps);
            appFees += Fees.amountOf(approved.amount, approved.appFeeBps);
            emit ShieldApproved(batch[i]);
        }
        totalValue -= protocolFees + appFees;
        payFees(
            FeeSplit({
                token: token,
                appId: appId,
                protocolFee: protocolFees,
                appFee: appFees,
                protocolFeeRecipient: screening.protocolFeeRecipient,
                appFeeRecipient: appFees == 0 ? address(0) : ghostPass.app(appId).feeRecipient
            })
        );
    }

    function reject(uint256[] calldata batch, bytes calldata signature) external {
        checkBatch(Decision.Reject, batch, signature);
        for (uint256 i = 0; i < batch.length; i++) {
            takeQueued(batch[i], ShieldStatus.Rejected);
            emit ShieldRejected(batch[i]);
        }
    }

    function refund(uint256 shieldId) external {
        Shield storage refunded = shields[requireShield(shieldId)];
        if (msg.sender != refunded.depositor) revert NotDepositor(shieldId, msg.sender);
        requireRefundable(shieldId, refunded);
        refunded.status = ShieldStatus.Refunded;
        totalValue -= refunded.amount;
        emit ShieldRefunded(shieldId, refunded.depositor, refunded.token, refunded.amount);
        pay(refunded.token, refunded.depositor, refunded.amount);
    }

    function screeningDigest(Decision decision, uint256[] calldata batch) public view returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                SCREENING_TAG,
                ResultDigest.domain(block.chainid, address(this)),
                decision,
                keccak256(abi.encodePacked(batch))
            )
        );
    }

    function checkBatch(Decision decision, uint256[] calldata batch, bytes calldata signature)
        private
        view
        returns (ScreeningSettings memory screening)
    {
        if (batch.length == 0) revert EmptyBatch();
        screening = settings.screeningSettings();
        (bytes memory publicKey, bytes memory mlDsaSignature) = abi.decode(signature, (bytes, bytes));
        bytes32 keyHash = keccak256(publicKey);
        if (keyHash != screening.screenerKeyHash) revert WrongScreenerKey(keyHash);
        bytes memory message = abi.encodePacked(screeningDigest(decision, batch));
        if (!MlDsa65.verify(publicKey, mlDsaSignature, message)) revert InvalidScreenerSignature();
    }

    function takeQueued(uint256 shieldId, ShieldStatus next) private returns (Shield storage queued) {
        queued = shields[requireShield(shieldId)];
        if (queued.status != ShieldStatus.Queued) revert ShieldNotQueued(shieldId, queued.status);
        queued.status = next;
    }

    function requireRefundable(uint256 shieldId, Shield storage queued) private view {
        if (queued.status == ShieldStatus.Rejected) return;
        if (queued.status != ShieldStatus.Queued) revert ShieldNotRefundable(shieldId, queued.status);
        uint256 availableAt = uint256(queued.queuedAt) + settings.screeningSettings().refundDelay;
        if (block.timestamp < availableAt) revert RefundNotAvailable(shieldId, availableAt);
    }
}
