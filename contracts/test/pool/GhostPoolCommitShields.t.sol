// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {CommitteeSignature, CommitteeVerifier} from "../../src/CommitteeVerifier.sol";
import {GhostPass} from "../../src/GhostPass.sol";
import {GhostPool} from "../../src/GhostPool.sol";
import {INoteTree} from "../../src/INoteTree.sol";
import {ResultKind} from "../../src/lib/ResultDigest.sol";
import {FixedPoolSettings} from "../../src/pool/FixedPoolSettings.sol";
import {NoteTree} from "../../src/pool/NoteTree.sol";
import {IPoolSettings, PoolSettings, ScreeningSettings} from "../../src/pool/PoolSettings.sol";
import {Screening} from "../../src/pool/Screening.sol";
import {ShieldCommits} from "../../src/pool/ShieldCommits.sol";
import {ShieldQueue} from "../../src/pool/ShieldQueue.sol";
import {SignedResult, SignedResults} from "../../src/pool/SignedResults.sol";
import {AppRegistrationVector, AppRegistrationVectors} from "../utils/AppRegistrationVectors.sol";
import {ChangeableCommitteeKeys} from "../utils/ChangeableCommitteeKeys.sol";
import {CommitShieldsVector, CommitShieldsVectors} from "../utils/CommitShieldsVectors.sol";
import {EmptySubtreeVectors} from "../utils/EmptySubtreeVectors.sol";
import {GasProbe} from "../utils/GasProbe.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";
import {TestCommittee} from "../utils/TestCommittee.sol";

contract GhostPoolCommitShieldsTest is Test {
    event ShieldCommitted(uint256 indexed shieldId, uint256 leafIndex);

    bytes private constant EMPTY_TREE_ROOT =
        hex"d0768e2d25370274bf2518480072d47893002c0d002cf033ae957c3dcf6b1f4bc861c043f43afe759c881a1bd9874d3d";
    uint64 private constant MIN_SHIELD = 100_000;
    uint64 private constant MAX_SHIELD = 100_000_000;
    uint64 private constant POOL_CAP = 5_000_000_000;
    uint16 private constant PROTOCOL_FEE_BPS = 10;
    uint256 private constant APP_ID = 1;
    uint16 private constant APP_FEE_BPS = 30;
    uint256 private constant FUNDS = 1_000_000_000;

    GhostPass private pass;
    GhostPool private pool;
    ShieldTestToken private token;
    ShieldTestToken private secondToken;
    address private depositor = makeAddr("depositor");
    address private anyone = makeAddr("anyone");

    function setUp() public {
        TestCommittee.install();
        registerApp();
        token = new ShieldTestToken(6, ShieldTestToken.Behavior.Standard);
        secondToken = new ShieldTestToken(6, ShieldTestToken.Behavior.Standard);
        pool = deployPool(vector(0).pool);
        fund(token);
        fund(secondToken);
    }

    function test_TheFirstRootIsTheRootOfTheEmptyTree() public view {
        assertEq(pool.currentRoot(), EMPTY_TREE_ROOT);
        assertEq(pool.noteCount(), 0);
        assertEq(pool.nonce(), 0);
        assertTrue(pool.isRecentRoot(EMPTY_TREE_ROOT));
    }

    function test_TheFirstRootIsTheSharedEmptySubtreeVectorOfHeight20() public view {
        assertEq(pool.currentRoot(), EmptySubtreeVectors.rootAt(20));
    }

    function test_ApprovedShieldsBecomeNotesInTheOrderOfTheResults() public {
        shieldAndApproveTheVectorShields();

        bytes memory firstSignatures = signedBy(vector(0), 1, 2);
        expectCommitted(vector(0));
        vm.prank(anyone);
        pool.commitShields(resultOf(vector(0)), firstSignatures);

        assertEq(pool.noteCount(), 2);
        assertEq(pool.currentRoot(), vector(0).newRoot);
        assertEq(pool.nonce(), 1);
        assertStatus(1, ShieldQueue.ShieldStatus.Committed);
        assertStatus(2, ShieldQueue.ShieldStatus.Committed);
        assertStatus(3, ShieldQueue.ShieldStatus.Approved);

        bytes memory secondSignatures = signedBy(vector(1), 2, 3);
        expectCommitted(vector(1));
        pool.commitShields(resultOf(vector(1)), secondSignatures);

        assertEq(pool.noteCount(), 3);
        assertEq(pool.currentRoot(), vector(1).newRoot);
        assertEq(pool.nonce(), 2);
        assertStatus(3, ShieldQueue.ShieldStatus.Committed);
        assertTrue(pool.isRecentRoot(EMPTY_TREE_ROOT));
        assertTrue(pool.isRecentRoot(vector(0).newRoot));
        assertTrue(pool.isRecentRoot(vector(1).newRoot));
    }

    function test_ThePoolSignsTheDigestOfTheVectors() public view {
        for (uint256 i = 0; i < vectorCount(); i++) {
            assertEq(pool.resultDigest(ResultKind.CommitShields, resultOf(vector(i))), vector(i).digest);
        }
    }

    function test_ApprovedShieldsOfATokenThatIsNoLongerApprovedStillCommit() public {
        shieldAndApproveTheVectorShields();
        removeToken(address(token));
        removeToken(address(secondToken));

        pool.commitShields(resultOf(vector(0)), signedBy(vector(0), 1, 2));

        assertStatus(1, ShieldQueue.ShieldStatus.Committed);
        assertStatus(2, ShieldQueue.ShieldStatus.Committed);
    }

    function test_CommittingKeepsTheFundsAndTheTotalValue() public {
        shieldAndApproveTheVectorShields();
        uint256 totalValue = pool.totalValue();

        pool.commitShields(resultOf(vector(0)), signedBy(vector(0), 1, 3));

        assertEq(pool.totalValue(), totalValue);
        assertEq(token.balanceOf(address(pool)) + secondToken.balanceOf(address(pool)), totalValue);
    }

    function test_ALateCopyRevertsOnTheNonceCheckAtLowCost() public {
        shieldAndApproveTheVectorShields();
        SignedResult memory result = resultOf(vector(0));
        bytes memory signatures = signedBy(vector(0), 1, 2);
        pool.commitShields(result, signatures);

        bytes memory call = abi.encodeCall(ShieldCommits.commitShields, (result, signatures));
        (bool success, bytes memory revertData, uint256 used) = new GasProbe().measure(address(pool), call);

        assertFalse(success);
        assertEq(revertData, abi.encodeWithSelector(SignedResults.WrongNonce.selector, 0, 1));
        assertLt(used, 10_000);
    }

    function test_AWrongOldRootReverts() public {
        shieldAndApproveTheVectorShields();
        SignedResult memory result = resultOf(vector(0));
        result.oldRoot = vector(1).oldRoot;

        expectCommitRevert(pool, SignedResults.WrongOldRoot.selector, result, signAll(result));
    }

    function test_OneValidSignatureReverts() public {
        shieldAndApproveTheVectorShields();
        SignedResult memory result = resultOf(vector(0));
        bytes32 digest = pool.resultDigest(ResultKind.CommitShields, result);

        expectCommitRevert(
            pool,
            abi.encodeWithSelector(CommitteeVerifier.NotEnoughSignatures.selector, 1, 2),
            result,
            TestCommittee.oneSignature(digest, 1)
        );
        assertEq(pool.nonce(), 0);
    }

    function test_OneValidAndOneBadSignatureRevert() public {
        shieldAndApproveTheVectorShields();
        SignedResult memory result = resultOf(vector(0));
        CommitteeSignature[] memory entries = new CommitteeSignature[](2);
        entries[0] = TestCommittee.entry(1, vector(0).digest);
        entries[1] = CommitteeSignature({
            node: 2, publicKey: TestCommittee.publicKey(2), signature: TestCommittee.signatureBytes(2, vector(0).digest)
        });

        expectCommitRevert(
            pool, abi.encodeWithSelector(CommitteeVerifier.InvalidSignature.selector, 2), result, abi.encode(entries)
        );
        assertEq(pool.nonce(), 0);
    }

    function test_SignaturesOverATransactResultDoNotCommitShields() public {
        shieldAndApproveTheVectorShields();
        SignedResult memory result = resultOf(vector(0));
        bytes32 transactDigest = pool.resultDigest(ResultKind.Transact, result);

        expectCommitRevert(
            pool,
            abi.encodeWithSelector(CommitteeVerifier.InvalidSignature.selector, 1),
            result,
            TestCommittee.signatures(transactDigest)
        );
    }

    function test_AResultForAnotherPoolReverts() public {
        GhostPool other = deployPool(makeAddr("other pool"));
        SignedResult memory result = resultOf(vector(0));
        bytes memory signatures = signedBy(vector(0), 1, 2);

        expectCommitRevert(
            other, abi.encodeWithSelector(CommitteeVerifier.InvalidSignature.selector, 1), result, signatures
        );
    }

    function test_AShieldThatIsNotApprovedReverts() public {
        shieldTheVectorShields();
        approveOne(1);
        rejectOne(2);

        expectCommitRevert(
            pool,
            abi.encodeWithSelector(ShieldCommits.ShieldNotApproved.selector, 2, ShieldQueue.ShieldStatus.Rejected),
            resultOf(vector(0)),
            signedBy(vector(0), 1, 2)
        );

        SignedResult memory queued = signedResult(ids(3, 1), commitmentsOf(vector(1), 1), memosOf(vector(1), 1));
        expectCommitRevert(
            pool,
            abi.encodeWithSelector(ShieldCommits.ShieldNotApproved.selector, 3, ShieldQueue.ShieldStatus.Queued),
            queued,
            signAll(queued)
        );
    }

    function test_AnUnknownShieldReverts() public {
        expectCommitRevert(
            pool,
            abi.encodeWithSelector(ShieldQueue.UnknownShield.selector, 1),
            resultOf(vector(0)),
            signedBy(vector(0), 1, 2)
        );
    }

    function test_ACommittedShieldCannotBeCommittedAgainOrRefunded() public {
        shieldAndApproveTheVectorShields();
        pool.commitShields(resultOf(vector(0)), signedBy(vector(0), 1, 2));

        SignedResult memory again = signedResult(ids(1), commitmentsOf(vector(0), 1), memosOf(vector(0), 1));
        expectCommitRevert(
            pool,
            abi.encodeWithSelector(ShieldCommits.ShieldNotApproved.selector, 1, ShieldQueue.ShieldStatus.Committed),
            again,
            signAll(again)
        );

        vm.warp(block.timestamp + 30 days);
        vm.expectRevert(
            abi.encodeWithSelector(Screening.ShieldNotRefundable.selector, 1, ShieldQueue.ShieldStatus.Committed)
        );
        vm.prank(depositor);
        pool.refund(1);
    }

    function test_AShieldTwiceInOneResultReverts() public {
        shieldAndApproveTheVectorShields();
        uint256[] memory twice = new uint256[](2);
        twice[0] = 1;
        twice[1] = 1;
        SignedResult memory result = signedResult(twice, vector(0).commitments, memosOf(vector(0), 2));

        expectCommitRevert(
            pool,
            abi.encodeWithSelector(ShieldCommits.ShieldNotApproved.selector, 1, ShieldQueue.ShieldStatus.Committed),
            result,
            signAll(result)
        );
    }

    function test_AProofHashThatIsNotTheHashOfTheShieldIdsReverts() public {
        shieldAndApproveTheVectorShields();
        SignedResult memory result = resultOf(vector(0));
        result.proofHash = keccak256("another proof");

        expectCommitRevert(
            pool,
            abi.encodeWithSelector(ShieldCommits.WrongProofHash.selector, result.proofHash, vector(0).proofHash),
            result,
            signAll(result)
        );
    }

    function test_PublicDataThatDoesNotMatchTheShieldsReverts() public {
        shieldAndApproveTheVectorShields();

        SignedResult memory fewerCommitments = signedResult(ids(2), commitmentsOf(vector(0), 1), memosOf(vector(0), 2));
        expectCommitRevert(
            pool,
            abi.encodeWithSelector(ShieldCommits.ShieldCountMismatch.selector, 2, 1),
            fewerCommitments,
            signAll(fewerCommitments)
        );

        SignedResult memory fewerMemos = signedResult(ids(2), vector(0).commitments, memosOf(vector(0), 1));
        expectCommitRevert(
            pool, abi.encodeWithSelector(NoteTree.MemoCountMismatch.selector, 2, 1), fewerMemos, signAll(fewerMemos)
        );

        SignedResult memory empty = signedResult(new uint256[](0), new bytes[](0), new bytes[](0));
        expectCommitRevert(pool, NoteTree.NoCommitments.selector, empty, signAll(empty));
    }

    function test_ACommitmentOrRootThatIsNotADigestReverts() public {
        shieldAndApproveTheVectorShields();
        bytes[] memory commitments = commitmentsOf(vector(0), 2);
        commitments[1] = bytes.concat(hex"ffffffff", new bytes(44));
        SignedResult memory badCommitment = signedResult(ids(2), commitments, memosOf(vector(0), 2));
        expectCommitRevert(
            pool, abi.encodeWithSelector(NoteTree.InvalidCommitment.selector, 1), badCommitment, signAll(badCommitment)
        );

        SignedResult memory badRoot = resultOf(vector(0));
        badRoot.newRoot = bytes.concat(hex"ffffffff", new bytes(44));
        expectCommitRevert(pool, NoteTree.InvalidRoot.selector, badRoot, signAll(badRoot));
    }

    function test_ThePoolKeepsTheLast100Roots() public {
        bytes memory firstNewRoot = rootNumber(1);
        for (uint256 i = 1; i <= 100; i++) {
            shieldAs(token, MIN_SHIELD, APP_ID, vector(0).shields[0].hiddenOwner, vector(0).shields[0].memo);
            approveOne(i);
            SignedResult memory result = SignedResult({
                proofHash: keccak256(abi.encodePacked(ids(i, 1))),
                publicData: abi.encode(ids(i, 1), commitmentsOf(vector(0), 1), memosOf(vector(0), 1)),
                oldRoot: pool.currentRoot(),
                newRoot: rootNumber(i),
                nonce: i - 1
            });
            pool.commitShields(result, signAll(result));
            if (i == 99) {
                assertTrue(pool.isRecentRoot(EMPTY_TREE_ROOT));
            }
        }

        assertFalse(pool.isRecentRoot(EMPTY_TREE_ROOT));
        assertTrue(pool.isRecentRoot(firstNewRoot));
        assertTrue(pool.isRecentRoot(rootNumber(100)));
        assertEq(pool.noteCount(), 100);
    }

    function expectCommitRevert(
        GhostPool target,
        bytes memory revertData,
        SignedResult memory result,
        bytes memory signatures
    ) private {
        vm.expectRevert(revertData);
        target.commitShields(result, signatures);
    }

    function expectCommitRevert(GhostPool target, bytes4 selector, SignedResult memory result, bytes memory signatures)
        private
    {
        vm.expectRevert(selector);
        target.commitShields(result, signatures);
    }

    function vector(uint256 index) private view returns (CommitShieldsVector memory) {
        return CommitShieldsVectors.read()[index];
    }

    function vectorCount() private view returns (uint256) {
        return CommitShieldsVectors.read().length;
    }

    function registerApp() private {
        AppRegistrationVector memory app = AppRegistrationVectors.read()[0];
        TestCommittee.acceptInput(app.input);
        deployCodeTo("GhostPass.sol:GhostPass", app.ghostPass);
        pass = GhostPass(app.ghostPass);
        vm.prank(app.holder);
        pass.registerApp(app.appName, app.feeRecipient, app.feeBps, app.publicKey, app.signature);
    }

    function deployPool(address poolAddress) private returns (GhostPool) {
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
                screenerKeyHash: keccak256(TestCommittee.publicKey(TestCommittee.SCREENER)),
                refundDelay: 24 hours,
                protocolFeeRecipient: makeAddr("treasury")
            })
        );
        CommitteeVerifier verifier = new CommitteeVerifier(new ChangeableCommitteeKeys(TestCommittee.keyHashes()));
        deployCodeTo("GhostPool.sol:GhostPool", abi.encode(settings, pass, verifier), poolAddress);
        return GhostPool(poolAddress);
    }

    function removeToken(address removed) private {
        IPoolSettings settings = pool.settings();
        PoolSettings memory current = settings.poolSettings(removed);
        current.asset = 0;
        vm.mockCall(address(settings), abi.encodeCall(IPoolSettings.poolSettings, (removed)), abi.encode(current));
    }

    function fund(ShieldTestToken fundedToken) private {
        fundedToken.mint(depositor, FUNDS);
        vm.prank(depositor);
        fundedToken.approve(address(pool), type(uint256).max);
    }

    function shieldTheVectorShields() private {
        for (uint256 r = 0; r < vectorCount(); r++) {
            for (uint256 s = 0; s < vector(r).shields.length; s++) {
                bool firstAsset = vector(r).shields[s].asset == 1;
                shieldAs(
                    firstAsset ? token : secondToken,
                    firstAsset ? MIN_SHIELD : MAX_SHIELD,
                    firstAsset ? APP_ID : 0,
                    vector(r).shields[s].hiddenOwner,
                    vector(r).shields[s].memo
                );
            }
        }
        assertEq(pool.quoteShield(address(secondToken), MAX_SHIELD, 0).netAmount, vector(0).shields[1].netAmount);
        assertEq(pool.quoteShield(address(token), MIN_SHIELD, APP_ID).netAmount, vector(0).shields[0].netAmount);
    }

    function shieldAndApproveTheVectorShields() private {
        shieldTheVectorShields();
        approveOne(1);
        approveOne(2);
        approveOne(3);
    }

    function shieldAs(
        ShieldTestToken shieldToken,
        uint256 amount,
        uint256 appId,
        bytes memory hiddenOwner,
        bytes memory memo
    ) private {
        vm.prank(depositor);
        pool.shield(address(shieldToken), amount, hiddenOwner, appId, APP_FEE_BPS, memo);
    }

    function approveOne(uint256 shieldId) private {
        uint256[] memory batch = ids(shieldId, 1);
        pool.approve(batch, TestCommittee.screenerSignature(pool.screeningDigest(Screening.Decision.Approve, batch)));
    }

    function rejectOne(uint256 shieldId) private {
        uint256[] memory batch = ids(shieldId, 1);
        pool.reject(batch, TestCommittee.screenerSignature(pool.screeningDigest(Screening.Decision.Reject, batch)));
    }

    function resultOf(CommitShieldsVector memory vector) private pure returns (SignedResult memory) {
        return SignedResult({
            proofHash: vector.proofHash,
            publicData: vector.publicData,
            oldRoot: vector.oldRoot,
            newRoot: vector.newRoot,
            nonce: vector.nonce
        });
    }

    function signedResult(uint256[] memory shieldIds, bytes[] memory commitments, bytes[] memory memos)
        private
        view
        returns (SignedResult memory)
    {
        return SignedResult({
            proofHash: keccak256(abi.encodePacked(shieldIds)),
            publicData: abi.encode(shieldIds, commitments, memos),
            oldRoot: pool.currentRoot(),
            newRoot: vector(1).newRoot,
            nonce: pool.nonce()
        });
    }

    function signedBy(CommitShieldsVector memory vector, uint8 first, uint8 second) private returns (bytes memory) {
        return TestCommittee.signatures(vector.digest, first, second);
    }

    function signAll(SignedResult memory result) private returns (bytes memory) {
        return TestCommittee.signatures(pool.resultDigest(ResultKind.CommitShields, result));
    }

    function expectCommitted(CommitShieldsVector memory vector) private {
        for (uint256 i = 0; i < vector.shields.length; i++) {
            vm.expectEmit(address(pool));
            emit ShieldCommitted(vector.shields[i].shieldId, vector.firstLeafIndex + i);
        }
        vm.expectEmit(address(pool));
        emit INoteTree.NotesCommitted(
            vector.firstLeafIndex, vector.commitments, memosOf(vector, vector.shields.length), vector.newRoot
        );
    }

    function assertStatus(uint256 shieldId, ShieldQueue.ShieldStatus status) private view {
        assertEq(uint8(pool.getShield(shieldId).status), uint8(status));
    }

    function ids(uint256 count) private pure returns (uint256[] memory) {
        return ids(1, count);
    }

    function ids(uint256 first, uint256 count) private pure returns (uint256[] memory list) {
        list = new uint256[](count);
        for (uint256 i = 0; i < count; i++) {
            list[i] = first + i;
        }
    }

    function commitmentsOf(CommitShieldsVector memory vector, uint256 count)
        private
        pure
        returns (bytes[] memory list)
    {
        list = new bytes[](count);
        for (uint256 i = 0; i < count; i++) {
            list[i] = vector.commitments[i % vector.commitments.length];
        }
    }

    function memosOf(CommitShieldsVector memory vector, uint256 count) private pure returns (bytes[] memory list) {
        list = new bytes[](count);
        for (uint256 i = 0; i < count; i++) {
            list[i] = vector.shields[i % vector.shields.length].memo;
        }
    }

    function rootNumber(uint256 number) private pure returns (bytes memory) {
        return bytes.concat(bytes32(number), bytes16(0));
    }
}
