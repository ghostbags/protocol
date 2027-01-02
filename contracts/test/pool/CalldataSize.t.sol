// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {CommitteeSignature} from "../../src/CommitteeVerifier.sol";
import {MlDsa65} from "../../src/lib/MlDsa65.sol";
import {ResultDigest} from "../../src/lib/ResultDigest.sol";
import {Screening} from "../../src/pool/Screening.sol";
import {ShieldCommits} from "../../src/pool/ShieldCommits.sol";
import {ShieldMemo} from "../../src/pool/ShieldMemo.sol";
import {SignedResult} from "../../src/pool/SignedResults.sol";
import {PrivateSendData, Transact} from "../../src/pool/Transact.sol";

contract CalldataSizeTest is Test {
    uint256 internal constant MAX_CALLDATA = 64_000;
    uint256 internal constant MAX_SCREENING_BATCH = 500;
    uint256 internal constant MAX_COMMIT_BATCH = 64;
    uint256 internal constant DIGEST_LENGTH = 48;
    uint256 internal constant HANDSHAKE_MEMO_LENGTH = 1317;

    function test_TheLargestApprovalBatchStaysUnder64KB() public pure {
        bytes memory data = abi.encodeCall(Screening.approve, (largestScreeningBatch(), screenerSignature()));

        assertLt(data.length, MAX_CALLDATA);
    }

    function test_TheLargestRejectBatchStaysUnder64KB() public pure {
        bytes memory data = abi.encodeCall(Screening.reject, (largestScreeningBatch(), screenerSignature()));

        assertLt(data.length, MAX_CALLDATA);
    }

    function test_TheLargestCommitShieldsResultWithThreeSignaturesStaysUnder64KB() public pure {
        uint256[] memory shieldIds = new uint256[](MAX_COMMIT_BATCH);
        bytes[] memory commitments = new bytes[](MAX_COMMIT_BATCH);
        bytes[] memory memos = new bytes[](MAX_COMMIT_BATCH);
        for (uint256 i = 0; i < MAX_COMMIT_BATCH; i++) {
            shieldIds[i] = type(uint256).max - i;
            commitments[i] = new bytes(DIGEST_LENGTH);
            memos[i] = new bytes(ShieldMemo.TAGGED_LENGTH);
        }
        SignedResult memory result = signedResult(abi.encode(shieldIds, commitments, memos));

        bytes memory data = abi.encodeCall(ShieldCommits.commitShields, (result, committeeSignatures()));

        assertLt(data.length, MAX_CALLDATA);
    }

    function test_APrivateSendWithTwoHandshakeMemosAndThreeSignaturesStaysUnder64KB() public pure {
        PrivateSendData memory send;
        for (uint256 i = 0; i < 2; i++) {
            send.roots[i] = new bytes(DIGEST_LENGTH);
            send.nullifiers[i] = new bytes(DIGEST_LENGTH);
            send.commitments[i] = new bytes(DIGEST_LENGTH);
            send.memos[i] = new bytes(HANDSHAKE_MEMO_LENGTH);
        }
        send.token = address(type(uint160).max);
        send.asset = type(uint32).max;
        send.fee = type(uint256).max;
        send.memoHash = bytes32(type(uint256).max);
        SignedResult memory result = signedResult(abi.encode(uint8(0), send));

        bytes memory data = abi.encodeCall(Transact.transact, (result, committeeSignatures()));

        assertLt(data.length, MAX_CALLDATA);
    }

    function signedResult(bytes memory publicData) internal pure returns (SignedResult memory) {
        return SignedResult({
            proofHash: bytes32(type(uint256).max),
            publicData: publicData,
            oldRoot: new bytes(ResultDigest.ROOT_LENGTH),
            newRoot: new bytes(ResultDigest.ROOT_LENGTH),
            nonce: type(uint256).max
        });
    }

    function committeeSignatures() internal pure returns (bytes memory) {
        CommitteeSignature[] memory entries = new CommitteeSignature[](3);
        for (uint8 node = 1; node <= 3; node++) {
            entries[node - 1] =
                CommitteeSignature(node, new bytes(MlDsa65.PUBLIC_KEY_LENGTH), new bytes(MlDsa65.SIGNATURE_LENGTH));
        }
        return abi.encode(entries);
    }

    function largestScreeningBatch() internal pure returns (uint256[] memory batch) {
        batch = new uint256[](MAX_SCREENING_BATCH);
        for (uint256 i = 0; i < batch.length; i++) {
            batch[i] = type(uint256).max - i;
        }
    }

    function screenerSignature() internal pure returns (bytes memory) {
        return abi.encode(new bytes(MlDsa65.PUBLIC_KEY_LENGTH), new bytes(MlDsa65.SIGNATURE_LENGTH));
    }
}
