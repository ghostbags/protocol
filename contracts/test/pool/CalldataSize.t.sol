// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {Screening} from "../../src/pool/Screening.sol";
import {MlDsa65} from "../../src/lib/MlDsa65.sol";

contract CalldataSizeTest is Test {
    uint256 internal constant MAX_CALLDATA = 64_000;
    uint256 internal constant MAX_SCREENING_BATCH = 500;

    function test_TheLargestApprovalBatchStaysUnder64KB() public pure {
        bytes memory data = abi.encodeCall(Screening.approve, (largestScreeningBatch(), screenerSignature()));

        assertLt(data.length, MAX_CALLDATA);
    }

    function test_TheLargestRejectBatchStaysUnder64KB() public pure {
        bytes memory data = abi.encodeCall(Screening.reject, (largestScreeningBatch(), screenerSignature()));

        assertLt(data.length, MAX_CALLDATA);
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
