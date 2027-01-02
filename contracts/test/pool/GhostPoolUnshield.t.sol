// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {CommitteeVerifier} from "../../src/CommitteeVerifier.sol";
import {GhostPass} from "../../src/GhostPass.sol";
import {GhostPool} from "../../src/GhostPool.sol";
import {INoteTree} from "../../src/INoteTree.sol";
import {IERC20} from "../../src/lib/IERC20.sol";
import {ResultKind} from "../../src/lib/ResultDigest.sol";
import {FeePayments} from "../../src/pool/FeePayments.sol";
import {FixedPoolSettings} from "../../src/pool/FixedPoolSettings.sol";
import {IPoolSettings, PoolSettings, ScreeningSettings} from "../../src/pool/PoolSettings.sol";
import {Screening} from "../../src/pool/Screening.sol";
import {ShieldQueue} from "../../src/pool/ShieldQueue.sol";
import {SignedResult, SignedResults} from "../../src/pool/SignedResults.sol";
import {Transact, UNSHIELD, UnshieldData, UnshieldQuote} from "../../src/pool/Transact.sol";
import {ChangeableCommitteeKeys} from "../utils/ChangeableCommitteeKeys.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";
import {TestCommittee} from "../utils/TestCommittee.sol";
import {UnshieldProofVector, UnshieldProofVectors} from "../utils/UnshieldProofVectors.sol";

contract GhostPoolUnshieldTest is Test {
    uint64 private constant MIN_SHIELD = 100_000;
    uint64 private constant MAX_SHIELD = 100_000_000;
    uint64 private constant POOL_CAP = 5_000_000_000;
    uint16 private constant PROTOCOL_FEE_BPS = 10;
    uint16 private constant APP_FEE_BPS = 20;
    uint256 private constant SHIELD_AMOUNT = 1_000_000;
    uint256 private constant FUNDS = 1_000_000_000;
    bytes private constant SHIELD_OWNER =
        hex"010000000200000003000000040000000500000006000000070000000800000009000000100000001100000012000000";

    uint256 private constant PARTIAL = 0;
    uint256 private constant OTHER_POOL = 1;
    uint256 private constant WHOLE = 2;

    GhostPool private pool;
    FixedPoolSettings private settings;
    ShieldTestToken private token;
    address private ghostPass = makeAddr("ghost pass");
    address private depositor = makeAddr("depositor");
    address private relayer = makeAddr("relayer");
    address private treasury = makeAddr("treasury");
    address private appFeeRecipient = makeAddr("app fee recipient");

    function setUp() public {
        TestCommittee.install();
        vm.chainId(vector(PARTIAL).chainId);
        deployCodeTo(
            "ShieldTestTokens.sol:ShieldTestToken",
            abi.encode(uint8(6), ShieldTestToken.Behavior.Standard),
            vector(PARTIAL).token
        );
        token = ShieldTestToken(vector(PARTIAL).token);
        mockApp(1, APP_FEE_BPS);
        pool = deployPool(vector(PARTIAL).pool);
        token.mint(depositor, FUNDS);
        vm.prank(depositor);
        token.approve(address(pool), type(uint256).max);
        commitAShieldWithRoot(dataOf(PARTIAL).root);
    }

    function test_AnUnshieldPaysTheProtocolFeeTheAppFeeAndTheNetworkFeeAndTheRestToTheRecipient() public {
        UnshieldData memory data = dataOf(PARTIAL);
        SignedResult memory result = unshieldOf(PARTIAL);
        uint256 totalValue = pool.totalValue();
        uint256 poolBalance = token.balanceOf(address(pool));
        uint256 treasuryBalance = token.balanceOf(treasury);
        uint256 protocolFee = data.amount * PROTOCOL_FEE_BPS / 10_000;
        uint256 appFee = data.amount * APP_FEE_BPS / 10_000;
        bytes memory signatures = signAll(result);

        vm.expectEmit(address(pool));
        emit FeePayments.ProtocolFeePaid(address(token), treasury, protocolFee);
        vm.expectEmit(address(pool));
        emit FeePayments.AppFeePaid(1, address(token), appFeeRecipient, appFee);
        vm.prank(relayer);
        pool.transact(result, signatures);

        assertEq(protocolFee, 600);
        assertEq(appFee, 1200);
        assertEq(token.balanceOf(data.recipient), data.amount - protocolFee - appFee);
        assertEq(token.balanceOf(data.recipient), 598_200);
        assertEq(token.balanceOf(appFeeRecipient), appFee);
        assertEq(token.balanceOf(treasury), treasuryBalance + protocolFee);
        assertEq(token.balanceOf(relayer), data.fee);
        assertEq(token.balanceOf(address(pool)), poolBalance - data.amount - data.fee);
        assertEq(pool.totalValue(), totalValue - data.amount - data.fee);
        assertTrue(pool.nullifierSpent(data.nullifier));
    }

    function test_AnUnshieldWithChangeAddsTheChangeNoteAndEmitsUnshielded() public {
        UnshieldData memory data = dataOf(PARTIAL);
        SignedResult memory result = unshieldOf(PARTIAL);
        uint256 firstLeaf = pool.noteCount();
        bytes[] memory commitments = new bytes[](1);
        commitments[0] = data.changeCommitment;
        bytes[] memory memos = new bytes[](1);
        memos[0] = data.changeMemo;
        bytes memory signatures = signAll(result);

        vm.expectEmit(address(pool));
        emit INoteTree.NotesCommitted(firstLeaf, commitments, memos, result.newRoot);
        vm.expectEmit(address(pool));
        emit Transact.Unshielded(keccak256(data.nullifier), data.recipient, address(token), data.amount, 598_200);
        pool.transact(result, signatures);

        assertEq(pool.noteCount(), firstLeaf + 1);
        assertEq(pool.currentRoot(), result.newRoot);
        assertEq(pool.nonce(), 2);
    }

    function test_AWholeNoteUnshieldAddsNoNoteKeepsTheRootAndTakesNoAppFee() public {
        commitAShieldWithRoot(dataOf(WHOLE).root);
        UnshieldData memory data = dataOf(WHOLE);
        SignedResult memory result = unshieldOf(WHOLE);
        result.newRoot = result.oldRoot;
        uint256 noteCount = pool.noteCount();

        vm.recordLogs();
        pool.transact(result, signAll(result));

        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 2);
        assertEq(logs[0].topics[0], Transact.Unshielded.selector);
        assertEq(logs[1].topics[0], FeePayments.ProtocolFeePaid.selector);
        assertEq(pool.noteCount(), noteCount);
        assertEq(pool.currentRoot(), result.oldRoot);
        assertEq(pool.nonce(), 3);
        assertEq(token.balanceOf(data.recipient), data.amount - data.amount * PROTOCOL_FEE_BPS / 10_000);
        assertEq(token.balanceOf(appFeeRecipient), 0);
    }

    function test_AWholeNoteUnshieldWithANewRootReverts() public {
        commitAShieldWithRoot(dataOf(WHOLE).root);
        SignedResult memory result = unshieldOf(WHOLE);

        expectTransactRevert(abi.encodeWithSelector(Transact.WrongNewRoot.selector), result, signAll(result));
    }

    function test_AChangeMemoWithoutAChangeNoteReverts() public {
        commitAShieldWithRoot(dataOf(WHOLE).root);
        UnshieldData memory data = dataOf(WHOLE);
        data.changeMemo = dataOf(PARTIAL).changeMemo;
        data.memoHash = pool.unshieldMemoHash(data.appId, data.maxAppFeeBps, data.token, data.changeMemo);
        SignedResult memory result = resultWith(data);
        result.newRoot = result.oldRoot;

        expectTransactRevert(abi.encodeWithSelector(Transact.UnexpectedChangeMemo.selector), result, signAll(result));
    }

    function test_ThePoolDecodesTheVectorPublicDataAndRecomputesItsMemoHash() public view {
        UnshieldProofVector memory each = vector(PARTIAL);
        UnshieldData memory data = dataOf(PARTIAL);

        assertEq(pool.unshieldMemoHash(each.appId, each.maxAppFeeBps, each.token, each.changeMemo), each.memoHash);
        assertEq(data.memoHash, each.memoHash);
        assertEq(data.appId, 1);
        assertEq(data.maxAppFeeBps, 30);
        assertEq(data.recipient, 0x00000000000000000000000000000000000f4E5d);
    }

    function test_AnUnshieldForAnotherPoolRevertsOnTheMemoHash() public {
        UnshieldProofVector memory other = vector(OTHER_POOL);
        SignedResult memory result = unshieldOf(OTHER_POOL);
        bytes32 expected = pool.unshieldMemoHash(other.appId, other.maxAppFeeBps, other.token, other.changeMemo);

        expectTransactRevert(
            abi.encodeWithSelector(Transact.WrongMemoHash.selector, other.memoHash, expected), result, signAll(result)
        );
    }

    function test_AChangedAppIdRevertsEvenWhenSignedAgain() public {
        UnshieldData memory data = dataOf(PARTIAL);
        data.appId = 2;
        SignedResult memory result = resultWith(data);
        bytes32 expected = pool.unshieldMemoHash(2, data.maxAppFeeBps, data.token, data.changeMemo);

        expectTransactRevert(
            abi.encodeWithSelector(Transact.WrongMemoHash.selector, data.memoHash, expected), result, signAll(result)
        );
    }

    function test_AChangedMaxAppFeeRevertsEvenWhenSignedAgain() public {
        UnshieldData memory data = dataOf(PARTIAL);
        data.maxAppFeeBps = 100;
        SignedResult memory result = resultWith(data);
        bytes32 expected = pool.unshieldMemoHash(data.appId, 100, data.token, data.changeMemo);

        expectTransactRevert(
            abi.encodeWithSelector(Transact.WrongMemoHash.selector, data.memoHash, expected), result, signAll(result)
        );
    }

    function test_AChangedAppIdRecipientOrMaxAppFeeAfterSigningReverts() public {
        mockApp(2, APP_FEE_BPS);
        SignedResult memory result = unshieldOf(PARTIAL);
        bytes memory signatures = signAll(result);

        UnshieldData memory otherRecipient = dataOf(PARTIAL);
        otherRecipient.recipient = makeAddr("thief");
        expectSignatureRevert(withData(result, otherRecipient), signatures);

        UnshieldData memory otherApp = dataOf(PARTIAL);
        otherApp.appId = 2;
        otherApp.memoHash = pool.unshieldMemoHash(2, otherApp.maxAppFeeBps, otherApp.token, otherApp.changeMemo);
        expectSignatureRevert(withData(result, otherApp), signatures);

        UnshieldData memory otherMax = dataOf(PARTIAL);
        otherMax.maxAppFeeBps = 100;
        otherMax.memoHash = pool.unshieldMemoHash(otherMax.appId, 100, otherMax.token, otherMax.changeMemo);
        expectSignatureRevert(withData(result, otherMax), signatures);

        pool.transact(result, signatures);
        assertEq(token.balanceOf(dataOf(PARTIAL).recipient), 598_200);
    }

    function test_AnAppFeeAboveTheMaxAppFeeReverts() public {
        mockApp(1, 31);
        SignedResult memory result = unshieldOf(PARTIAL);

        expectTransactRevert(
            abi.encodeWithSelector(ShieldQueue.AppFeeTooHigh.selector, 31, 30), result, signAll(result)
        );
    }

    function test_AnAppFeeIncreaseUpToTheMaxAppFeeIsPaid() public {
        mockApp(1, 30);
        SignedResult memory result = unshieldOf(PARTIAL);

        pool.transact(result, signAll(result));

        assertEq(token.balanceOf(appFeeRecipient), 1800);
    }

    function test_AReusedNullifierReverts() public {
        SignedResult memory first = unshieldOf(PARTIAL);
        pool.transact(first, signAll(first));

        SignedResult memory again = unshieldOf(PARTIAL);
        expectTransactRevert(abi.encodeWithSelector(Transact.SpentNullifier.selector, 0), again, signAll(again));
    }

    function test_AProofRootThatIsNotARecentRootReverts() public {
        SignedResult memory result = unshieldOf(WHOLE);
        result.newRoot = result.oldRoot;

        expectTransactRevert(abi.encodeWithSelector(Transact.UnknownRoot.selector, 0), result, signAll(result));
    }

    function test_ATokenTransferToTheRecipientThatRevertsRevertsTheUnshield() public {
        UnshieldData memory data = dataOf(PARTIAL);
        vm.mockCallRevert(address(token), abi.encodeCall(IERC20.transfer, (data.recipient, 598_200)), "blocked");
        SignedResult memory result = unshieldOf(PARTIAL);

        expectTransactRevert(
            abi.encodeWithSelector(ShieldQueue.TokenTransferFailed.selector, address(token)), result, signAll(result)
        );
        assertFalse(pool.nullifierSpent(data.nullifier));
    }

    function test_UnshieldWorksDuringAPause() public {
        PoolSettings memory paused = settings.poolSettings(address(token));
        paused.shieldsPaused = true;
        vm.mockCall(address(settings), abi.encodeCall(IPoolSettings.poolSettings, (address(token))), abi.encode(paused));
        vm.expectRevert(ShieldQueue.ShieldsPaused.selector);
        vm.prank(depositor);
        pool.shield(address(token), SHIELD_AMOUNT, SHIELD_OWNER, 0, 0, dataOf(PARTIAL).changeMemo);

        SignedResult memory result = unshieldOf(PARTIAL);
        bytes memory signatures = signAll(result);
        vm.prank(relayer);
        pool.transact(result, signatures);

        assertEq(token.balanceOf(dataOf(PARTIAL).recipient), 598_200);
        assertEq(token.balanceOf(relayer), 2000);
    }

    function test_AnUnshieldOfARemovedTokenStillPaysTheRecipient() public {
        PoolSettings memory removed = settings.poolSettings(address(token));
        removed.asset = 0;
        vm.mockCall(
            address(settings), abi.encodeCall(IPoolSettings.poolSettings, (address(token))), abi.encode(removed)
        );
        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.TokenNotApproved.selector, address(token)));
        vm.prank(depositor);
        pool.shield(address(token), SHIELD_AMOUNT, SHIELD_OWNER, 0, 0, dataOf(PARTIAL).changeMemo);

        SignedResult memory result = unshieldOf(PARTIAL);
        bytes memory signatures = signAll(result);
        vm.prank(relayer);
        pool.transact(result, signatures);

        assertEq(token.balanceOf(dataOf(PARTIAL).recipient), 598_200);
        assertEq(token.balanceOf(relayer), 2000);
    }

    function test_QuoteUnshieldShowsTheFeesTheRecipientsAndTheNetAmount() public view {
        UnshieldQuote memory quote = pool.quoteUnshield(address(token), 600_000, 1);

        assertEq(quote.protocolFeeBps, PROTOCOL_FEE_BPS);
        assertEq(quote.appFeeBps, APP_FEE_BPS);
        assertEq(quote.protocolFee, 600);
        assertEq(quote.appFee, 1200);
        assertEq(quote.netAmount, 598_200);
        assertEq(quote.protocolFeeRecipient, treasury);
        assertEq(quote.appFeeRecipient, appFeeRecipient);

        UnshieldQuote memory noApp = pool.quoteUnshield(address(token), 600_000, 0);
        assertEq(noApp.appFee, 0);
        assertEq(noApp.appFeeRecipient, address(0));
        assertEq(noApp.netAmount, 599_400);
    }

    function test_TheUnshieldChecksRunBeforeTheSignatures() public {
        SignedResult memory first = unshieldOf(PARTIAL);
        pool.transact(first, signAll(first));

        UnshieldData memory unknownRootAndSpent = dataOf(PARTIAL);
        unknownRootAndSpent.root = dataOf(WHOLE).root;
        expectTransactRevert(
            abi.encodeWithSelector(Transact.UnknownRoot.selector, 0), resultWith(unknownRootAndSpent), ""
        );
        expectTransactRevert(abi.encodeWithSelector(Transact.SpentNullifier.selector, 0), unshieldOf(PARTIAL), "");
    }

    function expectSignatureRevert(SignedResult memory result, bytes memory signatures) private {
        vm.expectRevert(abi.encodeWithSelector(CommitteeVerifier.InvalidSignature.selector, 1));
        pool.transact(result, signatures);
    }

    function expectTransactRevert(bytes memory revertData, SignedResult memory result, bytes memory signatures)
        private
    {
        vm.expectRevert(revertData);
        pool.transact(result, signatures);
    }

    function vector(uint256 index) private view returns (UnshieldProofVector memory) {
        return UnshieldProofVectors.read()[index];
    }

    function dataOf(uint256 index) private view returns (UnshieldData memory data) {
        (, data) = abi.decode(vector(index).publicData, (uint8, UnshieldData));
    }

    function mockApp(uint256 appId, uint16 feeBps) private {
        vm.etch(ghostPass, hex"00");
        GhostPass.App memory app = GhostPass.App({
            name: "App", feeRecipient: appFeeRecipient, feeBps: feeBps, nonce: 1, publicKeyHash: bytes32(uint256(1))
        });
        vm.mockCall(ghostPass, abi.encodeCall(GhostPass.app, (appId)), abi.encode(app));
    }

    function deployPool(address poolAddress) private returns (GhostPool) {
        address[] memory tokens = new address[](1);
        tokens[0] = address(token);
        settings = new FixedPoolSettings(
            tokens,
            MIN_SHIELD,
            MAX_SHIELD,
            POOL_CAP,
            PROTOCOL_FEE_BPS,
            false,
            ScreeningSettings({
                screenerKeyHash: keccak256(TestCommittee.publicKey(TestCommittee.SCREENER)),
                refundDelay: 24 hours,
                protocolFeeRecipient: treasury
            })
        );
        CommitteeVerifier verifier = new CommitteeVerifier(new ChangeableCommitteeKeys(TestCommittee.keyHashes()));
        deployCodeTo("GhostPool.sol:GhostPool", abi.encode(settings, GhostPass(ghostPass), verifier), poolAddress);
        return GhostPool(poolAddress);
    }

    function commitAShieldWithRoot(bytes memory newRoot) private {
        vm.prank(depositor);
        uint256 shieldId = pool.shield(address(token), SHIELD_AMOUNT, SHIELD_OWNER, 0, 0, dataOf(PARTIAL).changeMemo);
        uint256[] memory batch = new uint256[](1);
        batch[0] = shieldId;
        pool.approve(batch, TestCommittee.screenerSignature(pool.screeningDigest(Screening.Decision.Approve, batch)));
        bytes[] memory commitments = new bytes[](1);
        commitments[0] = SHIELD_OWNER;
        bytes[] memory memos = new bytes[](1);
        memos[0] = dataOf(PARTIAL).changeMemo;
        SignedResult memory result = SignedResult({
            proofHash: keccak256(abi.encodePacked(batch)),
            publicData: abi.encode(batch, commitments, memos),
            oldRoot: pool.currentRoot(),
            newRoot: newRoot,
            nonce: pool.nonce()
        });
        pool.commitShields(result, TestCommittee.signatures(pool.resultDigest(ResultKind.CommitShields, result)));
    }

    function unshieldOf(uint256 index) private view returns (SignedResult memory result) {
        result = resultWith(dataOf(index));
        result.publicData = vector(index).publicData;
        result.proofHash = vector(index).proofHash;
    }

    function resultWith(UnshieldData memory data) private view returns (SignedResult memory) {
        return SignedResult({
            proofHash: keccak256("a proof"),
            publicData: abi.encode(UNSHIELD, data),
            oldRoot: pool.currentRoot(),
            newRoot: bytes.concat(bytes32(pool.nonce() + 1), bytes16(0)),
            nonce: pool.nonce()
        });
    }

    function withData(SignedResult memory result, UnshieldData memory data) private pure returns (SignedResult memory) {
        return SignedResult({
            proofHash: result.proofHash,
            publicData: abi.encode(UNSHIELD, data),
            oldRoot: result.oldRoot,
            newRoot: result.newRoot,
            nonce: result.nonce
        });
    }

    function signAll(SignedResult memory result) private returns (bytes memory) {
        return TestCommittee.signatures(pool.resultDigest(ResultKind.Transact, result));
    }
}
