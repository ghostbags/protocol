// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {CommitteeVerifier} from "../../src/CommitteeVerifier.sol";
import {GhostPass} from "../../src/GhostPass.sol";
import {GhostPool} from "../../src/GhostPool.sol";
import {INoteTree} from "../../src/INoteTree.sol";
import {ResultKind} from "../../src/lib/ResultDigest.sol";
import {FixedPoolSettings} from "../../src/pool/FixedPoolSettings.sol";
import {NoteTree} from "../../src/pool/NoteTree.sol";
import {IPoolSettings, PoolSettings, ScreeningSettings} from "../../src/pool/PoolSettings.sol";
import {Screening} from "../../src/pool/Screening.sol";
import {ShieldQueue} from "../../src/pool/ShieldQueue.sol";
import {SignedResult, SignedResults} from "../../src/pool/SignedResults.sol";
import {PRIVATE_SEND, PrivateSendData, Transact} from "../../src/pool/Transact.sol";
import {ChangeableCommitteeKeys} from "../utils/ChangeableCommitteeKeys.sol";
import {GasProbe} from "../utils/GasProbe.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";
import {TestCommittee} from "../utils/TestCommittee.sol";
import {TransferProofVector, TransferProofVectors} from "../utils/TransferProofVectors.sol";

contract GhostPoolTransactTest is Test {
    uint64 private constant MIN_SHIELD = 100_000;
    uint64 private constant MAX_SHIELD = 100_000_000;
    uint64 private constant POOL_CAP = 5_000_000_000;
    uint16 private constant PROTOCOL_FEE_BPS = 10;
    uint256 private constant SHIELD_AMOUNT = 1_000_000;
    uint256 private constant FUNDS = 1_000_000_000;

    GhostPool private pool;
    FixedPoolSettings private settings;
    ShieldTestToken private token;
    ShieldTestToken private otherToken;
    address private depositor = makeAddr("depositor");
    address private relayer = makeAddr("relayer");

    function setUp() public {
        TestCommittee.install();
        vm.chainId(vector(0).chainId);
        token = new ShieldTestToken(6, ShieldTestToken.Behavior.Standard);
        otherToken = new ShieldTestToken(6, ShieldTestToken.Behavior.Standard);
        pool = deployPool(vector(0).pool);
        token.mint(depositor, FUNDS);
        vm.prank(depositor);
        token.approve(address(pool), type(uint256).max);
        commitAShieldWithRoot(vector(0).roots[0]);
    }

    function test_APrivateSendSpendsTheNullifiersAddsTheNotesAndPaysTheNetworkFee() public {
        SignedResult memory result = sendOf(vector(0));
        uint256 poolBalance = token.balanceOf(address(pool));
        uint256 totalValue = pool.totalValue();
        uint256 firstLeaf = pool.noteCount();
        bytes[] memory commitments = list(vector(0).commitments);
        bytes[] memory memos = list(vector(0).memos);

        bytes memory signatures = signAll(result);

        vm.expectEmit(address(pool));
        emit INoteTree.NotesCommitted(firstLeaf, commitments, memos, result.newRoot);
        vm.prank(relayer);
        pool.transact(result, signatures);

        assertTrue(pool.nullifierSpent(vector(0).nullifiers[0]));
        assertTrue(pool.nullifierSpent(vector(0).nullifiers[1]));
        assertEq(pool.noteCount(), firstLeaf + 2);
        assertEq(pool.currentRoot(), result.newRoot);
        assertTrue(pool.isRecentRoot(vector(0).roots[0]));
        assertEq(pool.nonce(), 2);
        assertEq(token.balanceOf(relayer), vector(0).fee);
        assertEq(token.balanceOf(address(pool)), poolBalance - vector(0).fee);
        assertEq(pool.totalValue(), totalValue - vector(0).fee);
    }

    function test_AnySenderGetsTheNetworkFee() public {
        address anyone = makeAddr("anyone");
        SignedResult memory result = sendOf(vector(0));
        bytes memory signatures = signedBy(result, 1, 3);

        vm.prank(anyone);
        pool.transact(result, signatures);

        assertEq(token.balanceOf(anyone), vector(0).fee);
    }

    function test_TheNullifiersOfAnUnsentProofAreNotSpent() public view {
        assertFalse(pool.nullifierSpent(vector(0).nullifiers[0]));
        assertFalse(pool.nullifierSpent(vector(0).nullifiers[1]));
    }

    function test_ThePoolRecomputesTheMemoHashOfTheVectors() public {
        TransferProofVector memory otherPool = vector(1);
        assertTrue(otherPool.pool != address(pool));
        SignedResult memory forOtherPool = sendOf(otherPool);
        expectTransactRevert(
            abi.encodeWithSelector(Transact.WrongMemoHash.selector, otherPool.memoHash, memoHashOf(otherPool.memos)),
            forOtherPool,
            signAll(forOtherPool)
        );

        assertEq(pool.privateSendMemoHash(vector(0).memos), vector(0).memoHash);
        SignedResult memory forThisPool = sendOf(vector(0));
        pool.transact(forThisPool, signAll(forThisPool));
        assertTrue(pool.nullifierSpent(vector(0).nullifiers[0]));
    }

    function test_AMemoThatIsNotTheSignedMemoReverts() public {
        PrivateSendData memory data = dataOf(vector(0));
        data.memos[1] = data.memos[0];
        SignedResult memory result = resultWith(data);

        expectTransactRevert(
            abi.encodeWithSelector(Transact.WrongMemoHash.selector, data.memoHash, memoHashOf(data.memos)),
            result,
            signAll(result)
        );
    }

    function test_AReusedNullifierReverts() public {
        SignedResult memory first = sendOf(vector(0));
        pool.transact(first, signAll(first));

        SignedResult memory again = sendOf(vector(0));
        expectTransactRevert(abi.encodeWithSelector(Transact.SpentNullifier.selector, 0), again, signAll(again));

        PrivateSendData memory secondOnly = dataOf(vector(0));
        secondOnly.nullifiers[0] = bytes.concat(bytes32(uint256(7)), bytes16(0));
        SignedResult memory reusesSecond = resultWith(secondOnly);
        expectTransactRevert(
            abi.encodeWithSelector(Transact.SpentNullifier.selector, 1), reusesSecond, signAll(reusesSecond)
        );
    }

    function test_TheSameNullifierTwiceInOneResultReverts() public {
        PrivateSendData memory data = dataOf(vector(0));
        data.nullifiers[1] = data.nullifiers[0];
        SignedResult memory result = resultWith(data);

        expectTransactRevert(abi.encodeWithSelector(Transact.SpentNullifier.selector, 1), result, signAll(result));
    }

    function test_ANullifierThatIsNotADigestReverts() public {
        PrivateSendData memory data = dataOf(vector(0));
        data.nullifiers[1] = bytes.concat(hex"ffffffff", new bytes(44));
        SignedResult memory result = resultWith(data);

        expectTransactRevert(abi.encodeWithSelector(Transact.InvalidNullifier.selector, 1), result, signAll(result));
    }

    function test_ALateCopyRevertsOnTheNonceCheckAtLowCost() public {
        SignedResult memory result = sendOf(vector(0));
        bytes memory signatures = signAll(result);
        pool.transact(result, signatures);

        bytes memory call = abi.encodeCall(Transact.transact, (result, signatures));
        (bool success, bytes memory revertData, uint256 used) = new GasProbe().measure(address(pool), call);

        assertFalse(success);
        assertEq(revertData, abi.encodeWithSelector(SignedResults.WrongNonce.selector, 1, 2));
        assertLt(used, 10_000);
    }

    function test_AWrongOldRootReverts() public {
        SignedResult memory result = sendOf(vector(0));
        result.oldRoot = vector(2).roots[0];

        expectTransactRevert(abi.encodeWithSelector(SignedResults.WrongOldRoot.selector), result, signAll(result));
    }

    function test_AProofRootThatIsNotARecentRootReverts() public {
        PrivateSendData memory data = dataOf(vector(0));
        data.roots[1] = vector(2).roots[0];
        SignedResult memory result = resultWith(data);

        expectTransactRevert(abi.encodeWithSelector(Transact.UnknownRoot.selector, 1), result, signAll(result));
    }

    function test_AProofRootBeforeTheCurrentRootLands() public {
        commitAShieldWithRoot(vector(2).roots[0]);
        SignedResult memory result = sendOf(vector(0));
        assertTrue(keccak256(pool.currentRoot()) != keccak256(vector(0).roots[0]));

        pool.transact(result, signAll(result));

        assertTrue(pool.nullifierSpent(vector(0).nullifiers[0]));
    }

    function test_TheChecksRunInTheOrderOfTheSpec() public {
        SignedResult memory first = sendOf(vector(0));
        pool.transact(first, signAll(first));

        PrivateSendData memory unknownRootAndSpent = dataOf(vector(0));
        unknownRootAndSpent.roots[0] = vector(2).roots[0];
        SignedResult memory rootFirst = resultWith(unknownRootAndSpent);
        expectTransactRevert(abi.encodeWithSelector(Transact.UnknownRoot.selector, 0), rootFirst, "");

        SignedResult memory spentBeforeSignatures = sendOf(vector(0));
        expectTransactRevert(
            abi.encodeWithSelector(Transact.SpentNullifier.selector, 0), spentBeforeSignatures, hex"00"
        );
    }

    function test_OneValidSignatureReverts() public {
        SignedResult memory result = sendOf(vector(0));
        bytes32 digest = pool.resultDigest(ResultKind.Transact, result);

        expectTransactRevert(
            abi.encodeWithSelector(CommitteeVerifier.NotEnoughSignatures.selector, 1, 2),
            result,
            TestCommittee.oneSignature(digest, 1)
        );
        assertEq(pool.nonce(), 1);
        assertFalse(pool.nullifierSpent(vector(0).nullifiers[0]));
    }

    function test_SignaturesOverACommitShieldsResultDoNotTransact() public {
        SignedResult memory result = sendOf(vector(0));
        bytes32 commitDigest = pool.resultDigest(ResultKind.CommitShields, result);

        expectTransactRevert(
            abi.encodeWithSelector(CommitteeVerifier.InvalidSignature.selector, 1),
            result,
            TestCommittee.signatures(commitDigest)
        );
    }

    function test_ATokenWithAnotherAssetReverts() public {
        PrivateSendData memory wrongAsset = dataOf(vector(0));
        wrongAsset.asset = 2;
        SignedResult memory result = resultWith(wrongAsset);
        expectTransactRevert(
            abi.encodeWithSelector(Transact.WrongAsset.selector, address(token), 2, 1), result, signAll(result)
        );

        PrivateSendData memory unknownToken = dataOf(vector(0));
        unknownToken.token = address(otherToken);
        SignedResult memory unknown = resultWith(unknownToken);
        expectTransactRevert(
            abi.encodeWithSelector(Transact.WrongAsset.selector, address(otherToken), 1, 0), unknown, signAll(unknown)
        );
    }

    function test_AnUnknownActionReverts() public {
        SignedResult memory result = sendOf(vector(0));
        result.publicData = abi.encode(uint8(7), dataOf(vector(0)));

        expectTransactRevert(abi.encodeWithSelector(Transact.UnknownAction.selector, 7), result, signAll(result));
    }

    function test_ANewRootThatIsNotADigestReverts() public {
        SignedResult memory result = sendOf(vector(0));
        result.newRoot = bytes.concat(hex"ffffffff", new bytes(44));

        expectTransactRevert(abi.encodeWithSelector(NoteTree.InvalidRoot.selector), result, signAll(result));
    }

    function test_TransactWorksDuringAPause() public {
        PoolSettings memory paused = settings.poolSettings(address(token));
        paused.shieldsPaused = true;
        vm.mockCall(address(settings), abi.encodeCall(IPoolSettings.poolSettings, (address(token))), abi.encode(paused));
        vm.expectRevert(ShieldQueue.ShieldsPaused.selector);
        vm.prank(depositor);
        pool.shield(address(token), SHIELD_AMOUNT, vector(0).commitments[0], 0, 0, vector(0).memos[0]);

        SignedResult memory result = sendOf(vector(0));
        bytes memory signatures = signAll(result);
        vm.prank(relayer);
        pool.transact(result, signatures);

        assertTrue(pool.nullifierSpent(vector(0).nullifiers[0]));
        assertEq(token.balanceOf(relayer), vector(0).fee);
    }

    function test_APrivateSendOfARemovedTokenStillLands() public {
        PoolSettings memory removed = settings.poolSettings(address(token));
        removed.asset = 0;
        vm.mockCall(
            address(settings), abi.encodeCall(IPoolSettings.poolSettings, (address(token))), abi.encode(removed)
        );
        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.TokenNotApproved.selector, address(token)));
        vm.prank(depositor);
        pool.shield(address(token), SHIELD_AMOUNT, vector(0).commitments[0], 0, 0, vector(0).memos[0]);

        SignedResult memory result = sendOf(vector(0));
        bytes memory signatures = signAll(result);
        vm.prank(relayer);
        pool.transact(result, signatures);

        assertTrue(pool.nullifierSpent(vector(0).nullifiers[0]));
        assertEq(token.balanceOf(relayer), vector(0).fee);
    }

    function test_ThePoolHashesEachMemoForTheMemoHash() public view {
        for (uint256 i = 0; i < vectorCount(); i++) {
            TransferProofVector memory each = vector(i);
            bytes32 domain = keccak256(abi.encodePacked("GhostBags.v1", each.chainId, each.pool));
            assertEq(
                keccak256(abi.encodePacked(domain, keccak256(each.memos[0]), keccak256(each.memos[1]))), each.memoHash
            );
        }
    }

    function expectTransactRevert(bytes memory revertData, SignedResult memory result, bytes memory signatures)
        private
    {
        vm.expectRevert(revertData);
        pool.transact(result, signatures);
    }

    function vector(uint256 index) private view returns (TransferProofVector memory) {
        return TransferProofVectors.read()[index];
    }

    function vectorCount() private view returns (uint256) {
        return TransferProofVectors.read().length;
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
                protocolFeeRecipient: makeAddr("treasury")
            })
        );
        CommitteeVerifier verifier = new CommitteeVerifier(new ChangeableCommitteeKeys(TestCommittee.keyHashes()));
        GhostPass unusedPass = GhostPass(makeAddr("ghost pass"));
        deployCodeTo("GhostPool.sol:GhostPool", abi.encode(settings, unusedPass, verifier), poolAddress);
        return GhostPool(poolAddress);
    }

    function commitAShieldWithRoot(bytes memory newRoot) private {
        vm.prank(depositor);
        uint256 shieldId =
            pool.shield(address(token), SHIELD_AMOUNT, vector(0).commitments[0], 0, 0, vector(0).memos[0]);
        uint256[] memory batch = new uint256[](1);
        batch[0] = shieldId;
        pool.approve(batch, TestCommittee.screenerSignature(pool.screeningDigest(Screening.Decision.Approve, batch)));
        bytes[] memory commitments = new bytes[](1);
        commitments[0] = vector(0).commitments[0];
        bytes[] memory memos = new bytes[](1);
        memos[0] = vector(0).memos[0];
        SignedResult memory result = SignedResult({
            proofHash: keccak256(abi.encodePacked(batch)),
            publicData: abi.encode(batch, commitments, memos),
            oldRoot: pool.currentRoot(),
            newRoot: newRoot,
            nonce: pool.nonce()
        });
        pool.commitShields(result, TestCommittee.signatures(pool.resultDigest(ResultKind.CommitShields, result)));
    }

    function dataOf(TransferProofVector memory each) private view returns (PrivateSendData memory) {
        return PrivateSendData({
            roots: each.roots,
            nullifiers: each.nullifiers,
            commitments: each.commitments,
            token: address(token),
            asset: each.asset,
            fee: each.fee,
            memoHash: each.memoHash,
            memos: each.memos
        });
    }

    function sendOf(TransferProofVector memory each) private view returns (SignedResult memory result) {
        result = resultWith(dataOf(each));
        result.proofHash = each.proofHash;
    }

    function resultWith(PrivateSendData memory data) private view returns (SignedResult memory) {
        return SignedResult({
            proofHash: keccak256("a proof"),
            publicData: abi.encode(PRIVATE_SEND, data),
            oldRoot: pool.currentRoot(),
            newRoot: bytes.concat(bytes32(pool.nonce() + 1), bytes16(0)),
            nonce: pool.nonce()
        });
    }

    function memoHashOf(bytes[2] memory memos) private view returns (bytes32) {
        bytes32 domain = keccak256(abi.encodePacked("GhostBags.v1", block.chainid, address(pool)));
        return keccak256(abi.encodePacked(domain, keccak256(memos[0]), keccak256(memos[1])));
    }

    function signAll(SignedResult memory result) private returns (bytes memory) {
        return TestCommittee.signatures(pool.resultDigest(ResultKind.Transact, result));
    }

    function signedBy(SignedResult memory result, uint8 first, uint8 second) private returns (bytes memory) {
        return TestCommittee.signatures(pool.resultDigest(ResultKind.Transact, result), first, second);
    }

    function list(bytes[2] memory pair) private pure returns (bytes[] memory items) {
        items = new bytes[](2);
        items[0] = pair[0];
        items[1] = pair[1];
    }
}
