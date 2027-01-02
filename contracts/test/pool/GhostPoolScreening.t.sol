// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {GhostPass} from "../../src/GhostPass.sol";
import {GhostPool} from "../../src/GhostPool.sol";
import {IProofVerifier} from "../../src/IProofVerifier.sol";
import {FixedPoolSettings} from "../../src/pool/FixedPoolSettings.sol";
import {IPoolSettings, PoolSettings, ScreeningSettings} from "../../src/pool/PoolSettings.sol";
import {Screening} from "../../src/pool/Screening.sol";
import {ShieldQueue} from "../../src/pool/ShieldQueue.sol";
import {AppRegistrationVector, AppRegistrationVectors} from "../utils/AppRegistrationVectors.sol";
import {PrecompileStubs} from "../utils/PrecompileStub.sol";
import {PrecompileVector} from "../utils/PrecompileVectors.sol";
import {ScreeningBatchVector, ScreeningBatchVectors} from "../utils/ScreeningBatchVectors.sol";
import {ShieldNoteVector, ShieldNoteVectors} from "../utils/ShieldNoteVectors.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";

contract GhostPoolScreeningTest is Test {
    event ShieldApproved(uint256 indexed shieldId);
    event ShieldRejected(uint256 indexed shieldId);
    event ShieldRefunded(uint256 indexed shieldId, address indexed depositor, address indexed token, uint256 amount);
    event AppFeePaid(uint256 indexed appId, address indexed token, address feeRecipient, uint256 amount);
    event ProtocolFeePaid(address indexed token, address feeRecipient, uint256 amount);

    uint64 private constant MIN_SHIELD = 100_000;
    uint64 private constant MAX_SHIELD = 100_000_000;
    uint64 private constant POOL_CAP = 5_000_000_000;
    uint16 private constant PROTOCOL_FEE_BPS = 10;
    uint32 private constant REFUND_DELAY = 24 hours;
    uint256 private constant APP_ID = 1;
    uint16 private constant APP_FEE_BPS = 30;
    uint256 private constant FUNDS = 1_000_000_000;

    uint256 private constant APPROVE_1_AND_2 = 0;
    uint256 private constant APPROVE_1 = 1;
    uint256 private constant REJECT_1 = 2;
    uint256 private constant REJECT_1_AND_2 = 3;

    GhostPass private pass;
    GhostPool private pool;
    ShieldTestToken private token;
    ShieldTestToken private secondToken;
    ShieldNoteVector private note;
    ScreeningBatchVector[] private batches;
    address private appFeeRecipient;
    address private depositor = makeAddr("depositor");
    address private treasury = makeAddr("treasury");
    address private anyone = makeAddr("anyone");
    IProofVerifier private verifier = IProofVerifier(makeAddr("verifier"));

    function setUp() public {
        AppRegistrationVector[] memory apps = AppRegistrationVectors.read();
        ScreeningBatchVector[] memory read = ScreeningBatchVectors.read();
        for (uint256 i = 0; i < read.length; i++) {
            batches.push(read[i]);
        }
        PrecompileStubs.install(
            concat(AppRegistrationVectors.asPrecompileVectors(apps), ScreeningBatchVectors.asPrecompileVectors(read))
        );
        deployCodeTo("GhostPass.sol:GhostPass", apps[0].ghostPass);
        pass = GhostPass(apps[0].ghostPass);
        vm.prank(apps[0].holder);
        pass.registerApp(apps[0].appName, apps[0].feeRecipient, apps[0].feeBps, apps[0].publicKey, apps[0].signature);
        appFeeRecipient = apps[0].feeRecipient;

        token = new ShieldTestToken(6, ShieldTestToken.Behavior.Standard);
        secondToken = new ShieldTestToken(6, ShieldTestToken.Behavior.ReturnsNothing);
        pool = deployPool(read[0].pool, read[0].keyHash);
        note = ShieldNoteVectors.read()[0];
        fund(token);
        fund(secondToken);
    }

    function test_AnApprovedBatchPaysTheRecordedFeesAndMarksTheShieldsApproved() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        shieldAs(depositor, token, MAX_SHIELD, APP_ID);

        vm.expectEmit(address(pool));
        emit ShieldApproved(1);
        vm.expectEmit(address(pool));
        emit ShieldApproved(2);
        vm.expectEmit(address(pool));
        emit ProtocolFeePaid(address(token), treasury, 100 + 100_000);
        vm.expectEmit(address(pool));
        emit AppFeePaid(APP_ID, address(token), appFeeRecipient, 300 + 300_000);
        approve(APPROVE_1_AND_2);

        assertEq(token.balanceOf(treasury), 100_100);
        assertEq(token.balanceOf(appFeeRecipient), 300_300);
        assertEq(token.balanceOf(address(pool)), 99_600 + 99_600_000);
        assertEq(pool.totalValue(), 99_600 + 99_600_000);
        assertStatus(1, ShieldQueue.ShieldStatus.Approved);
        assertStatus(2, ShieldQueue.ShieldStatus.Approved);
    }

    function test_AnApprovalPaysATokenThatReturnsNoValue() public {
        shieldAs(depositor, secondToken, MAX_SHIELD, APP_ID);

        approve(APPROVE_1);

        assertEq(secondToken.balanceOf(treasury), 100_000);
        assertEq(secondToken.balanceOf(appFeeRecipient), 300_000);
        assertEq(secondToken.balanceOf(address(pool)), 99_600_000);
    }

    function test_AnApprovedBatchWithTwoTokensOrTwoAppsReverts() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        shieldAs(depositor, secondToken, MIN_SHIELD, APP_ID);
        vm.expectRevert(abi.encodeWithSelector(Screening.MixedBatch.selector, 2));
        approve(APPROVE_1_AND_2);

        reject(REJECT_1_AND_2);
        assertStatus(2, ShieldQueue.ShieldStatus.Rejected);
    }

    function test_AnApprovedBatchWithAShieldOfAnotherAppReverts() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        shieldAs(depositor, token, MIN_SHIELD, 0);

        vm.expectRevert(abi.encodeWithSelector(Screening.MixedBatch.selector, 2));
        approve(APPROVE_1_AND_2);
    }

    function test_AnApprovalUsesTheFeeRatesRecordedAtShieldTime() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        vm.mockCall(
            address(pool.settings()),
            abi.encodeCall(IPoolSettings.poolSettings, (address(token))),
            abi.encode(
                PoolSettings({
                    shieldsPaused: false,
                    asset: 1,
                    protocolFeeBps: 50,
                    minShield: MIN_SHIELD,
                    maxShield: MAX_SHIELD,
                    poolCap: POOL_CAP
                })
            )
        );
        GhostPass.App memory cheaper = pass.app(APP_ID);
        cheaper.feeBps = 5;
        vm.mockCall(address(pass), abi.encodeCall(GhostPass.app, (APP_ID)), abi.encode(cheaper));

        approve(APPROVE_1);

        assertEq(token.balanceOf(treasury), 100);
        assertEq(token.balanceOf(appFeeRecipient), 300);
        assertEq(token.balanceOf(address(pool)), 99_600);
    }

    function test_AShieldWithNoAppPaysNoAppFee() public {
        shieldAs(depositor, token, MIN_SHIELD, 0);

        vm.recordLogs();
        approve(APPROVE_1);

        assertEq(vm.getRecordedLogs().length, 2);
        assertEq(token.balanceOf(treasury), 100);
        assertEq(token.balanceOf(address(pool)), 99_900);
    }

    function test_AnyAccountCanSendABatch() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);

        vm.prank(anyone);
        pool.approve(batches[APPROVE_1].shieldIds, batches[APPROVE_1].screenerSignature);

        assertStatus(1, ShieldQueue.ShieldStatus.Approved);
    }

    function test_ARejectedShieldIsRefundedInFullAtOnce() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        vm.expectEmit(address(pool));
        emit ShieldRejected(1);
        reject(REJECT_1);
        assertStatus(1, ShieldQueue.ShieldStatus.Rejected);
        assertEq(token.balanceOf(address(pool)), MIN_SHIELD);

        vm.expectEmit(address(pool));
        emit ShieldRefunded(1, depositor, address(token), MIN_SHIELD);
        vm.prank(depositor);
        pool.refund(1);

        assertEq(token.balanceOf(depositor), FUNDS);
        assertEq(token.balanceOf(address(pool)), 0);
        assertEq(token.balanceOf(treasury), 0);
        assertEq(token.balanceOf(appFeeRecipient), 0);
        assertEq(pool.totalValue(), 0);
        assertStatus(1, ShieldQueue.ShieldStatus.Refunded);
    }

    function test_ARejectedBatchCanBeRefundedShieldByShield() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        shieldAs(depositor, secondToken, MAX_SHIELD, 0);
        reject(REJECT_1_AND_2);

        vm.startPrank(depositor);
        pool.refund(2);
        pool.refund(1);
        vm.stopPrank();

        assertEq(token.balanceOf(depositor), FUNDS);
        assertEq(secondToken.balanceOf(depositor), FUNDS);
        assertEq(pool.totalValue(), 0);
    }

    function test_AQueuedShieldIsRefundedInFullAfter24Hours() public {
        uint256 queuedAt = vm.getBlockTimestamp();
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);

        vm.warp(queuedAt + 24 hours - 1);
        vm.expectRevert(abi.encodeWithSelector(Screening.RefundNotAvailable.selector, 1, queuedAt + 24 hours));
        vm.prank(depositor);
        pool.refund(1);

        vm.warp(queuedAt + 24 hours);
        vm.prank(depositor);
        pool.refund(1);

        assertEq(token.balanceOf(depositor), FUNDS);
        assertEq(pool.totalValue(), 0);
        assertStatus(1, ShieldQueue.ShieldStatus.Refunded);
    }

    function test_ARefundBeforeARejectOr24HoursReverts() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);

        vm.expectRevert(abi.encodeWithSelector(Screening.RefundNotAvailable.selector, 1, block.timestamp + 24 hours));
        vm.prank(depositor);
        pool.refund(1);
    }

    function test_ARefundOfAnApprovedShieldReverts() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        approve(APPROVE_1);
        vm.warp(block.timestamp + 30 days);

        vm.expectRevert(
            abi.encodeWithSelector(Screening.ShieldNotRefundable.selector, 1, ShieldQueue.ShieldStatus.Approved)
        );
        vm.prank(depositor);
        pool.refund(1);
    }

    function test_ASecondRefundReverts() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        reject(REJECT_1);
        vm.prank(depositor);
        pool.refund(1);

        vm.expectRevert(
            abi.encodeWithSelector(Screening.ShieldNotRefundable.selector, 1, ShieldQueue.ShieldStatus.Refunded)
        );
        vm.prank(depositor);
        pool.refund(1);
    }

    function test_OnlyTheDepositorCanRefund() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        reject(REJECT_1);

        vm.expectRevert(abi.encodeWithSelector(Screening.NotDepositor.selector, 1, anyone));
        vm.prank(anyone);
        pool.refund(1);
    }

    function test_ARefundOfAnUnknownShieldReverts() public {
        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.UnknownShield.selector, 1));
        vm.prank(depositor);
        pool.refund(1);
    }

    function test_TheScreenerCanStillDecideAfter24HoursIfNoRefundCameFirst() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        vm.warp(block.timestamp + 25 hours);

        approve(APPROVE_1);

        assertStatus(1, ShieldQueue.ShieldStatus.Approved);
    }

    function test_ABatchWithAChangedSignatureByteReverts() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        ScreeningBatchVector memory batch = batches[APPROVE_1];
        bytes memory signature = batch.signature;
        signature[100] = bytes1(uint8(signature[100]) ^ 0x01);

        vm.expectRevert(Screening.InvalidScreenerSignature.selector);
        pool.approve(batch.shieldIds, abi.encode(batch.publicKey, signature));
        assertStatus(1, ShieldQueue.ShieldStatus.Queued);
    }

    function test_ABatchSignedWithAnotherKeyReverts() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        AppRegistrationVector memory app = AppRegistrationVectors.read()[0];

        vm.expectRevert(abi.encodeWithSelector(Screening.WrongScreenerKey.selector, keccak256(app.publicKey)));
        pool.approve(batches[APPROVE_1].shieldIds, abi.encode(app.publicKey, app.signature));
    }

    function test_AnApprovalSignatureDoesNotWorkAsAReject() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);

        vm.expectRevert(Screening.InvalidScreenerSignature.selector);
        pool.reject(batches[APPROVE_1].shieldIds, batches[APPROVE_1].screenerSignature);
        vm.expectRevert(Screening.InvalidScreenerSignature.selector);
        pool.approve(batches[REJECT_1].shieldIds, batches[REJECT_1].screenerSignature);
    }

    function test_ASignatureDoesNotWorkForAnotherBatch() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);

        vm.expectRevert(Screening.InvalidScreenerSignature.selector);
        pool.approve(batches[APPROVE_1_AND_2].shieldIds, batches[APPROVE_1].screenerSignature);
    }

    function test_ASignatureDoesNotWorkOnAnotherPool() public {
        GhostPool other = deployPool(makeAddr("other pool"), batches[0].keyHash);
        vm.prank(depositor);
        token.approve(address(other), type(uint256).max);
        vm.prank(depositor);
        other.shield(address(token), MIN_SHIELD, note.hiddenOwner, APP_ID, APP_FEE_BPS, note.memo);

        vm.expectRevert(Screening.InvalidScreenerSignature.selector);
        other.approve(batches[APPROVE_1].shieldIds, batches[APPROVE_1].screenerSignature);
    }

    function test_AnEmptyBatchReverts() public {
        vm.expectRevert(Screening.EmptyBatch.selector);
        pool.approve(new uint256[](0), batches[APPROVE_1].screenerSignature);
        vm.expectRevert(Screening.EmptyBatch.selector);
        pool.reject(new uint256[](0), batches[REJECT_1].screenerSignature);
    }

    function test_ABatchWithAShieldThatIsNotQueuedReverts() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        approve(APPROVE_1);

        bytes memory alreadyApproved =
            abi.encodeWithSelector(Screening.ShieldNotQueued.selector, 1, ShieldQueue.ShieldStatus.Approved);
        vm.expectRevert(alreadyApproved);
        approve(APPROVE_1_AND_2);
        vm.expectRevert(alreadyApproved);
        reject(REJECT_1);
        assertStatus(2, ShieldQueue.ShieldStatus.Queued);
    }

    function test_ABatchWithARejectedShieldReverts() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);
        reject(REJECT_1);

        vm.expectRevert(
            abi.encodeWithSelector(Screening.ShieldNotQueued.selector, 1, ShieldQueue.ShieldStatus.Rejected)
        );
        approve(APPROVE_1);
    }

    function test_ABatchWithAnUnknownShieldReverts() public {
        shieldAs(depositor, token, MIN_SHIELD, APP_ID);

        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.UnknownShield.selector, 2));
        approve(APPROVE_1_AND_2);
    }

    function test_ThePoolComputesTheScreeningDigestOfTheVectors() public view {
        for (uint256 i = 0; i < batches.length; i++) {
            Screening.Decision decision = batches[i].approve ? Screening.Decision.Approve : Screening.Decision.Reject;
            assertEq(pool.screeningDigest(decision, batches[i].shieldIds), batches[i].digest, batches[i].name);
        }
    }

    function deployPool(address poolAddress, bytes32 screenerKeyHash) private returns (GhostPool) {
        address[] memory tokens = new address[](2);
        tokens[0] = address(token);
        tokens[1] = address(secondToken);
        FixedPoolSettings settings = new FixedPoolSettings(
            tokens,
            MIN_SHIELD,
            MAX_SHIELD,
            POOL_CAP,
            PROTOCOL_FEE_BPS,
            false,
            ScreeningSettings({
                screenerKeyHash: screenerKeyHash, refundDelay: REFUND_DELAY, protocolFeeRecipient: treasury
            })
        );
        deployCodeTo("GhostPool.sol:GhostPool", abi.encode(settings, pass, verifier), poolAddress);
        return GhostPool(poolAddress);
    }

    function fund(ShieldTestToken fundedToken) private {
        fundedToken.mint(depositor, FUNDS);
        vm.prank(depositor);
        fundedToken.approve(address(pool), type(uint256).max);
    }

    function shieldAs(address from, ShieldTestToken shieldToken, uint256 amount, uint256 appId) private {
        vm.prank(from);
        pool.shield(address(shieldToken), amount, note.hiddenOwner, appId, APP_FEE_BPS, note.memo);
    }

    function approve(uint256 vector) private {
        pool.approve(batches[vector].shieldIds, batches[vector].screenerSignature);
    }

    function reject(uint256 vector) private {
        pool.reject(batches[vector].shieldIds, batches[vector].screenerSignature);
    }

    function assertStatus(uint256 shieldId, ShieldQueue.ShieldStatus status) private view {
        assertEq(uint8(pool.getShield(shieldId).status), uint8(status));
    }

    function concat(PrecompileVector[] memory a, PrecompileVector[] memory b)
        private
        pure
        returns (PrecompileVector[] memory out)
    {
        out = new PrecompileVector[](a.length + b.length);
        for (uint256 i = 0; i < a.length; i++) {
            out[i] = a[i];
        }
        for (uint256 i = 0; i < b.length; i++) {
            out[a.length + i] = b[i];
        }
    }
}
