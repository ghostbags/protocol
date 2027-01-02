// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {GhostPass} from "../../src/GhostPass.sol";
import {GhostPool} from "../../src/GhostPool.sol";
import {IProofVerifier} from "../../src/IProofVerifier.sol";
import {FixedPoolSettings} from "../../src/pool/FixedPoolSettings.sol";
import {PoolBase} from "../../src/pool/PoolBase.sol";
import {IPoolSettings, PoolSettings, ScreeningSettings} from "../../src/pool/PoolSettings.sol";
import {ShieldQueue} from "../../src/pool/ShieldQueue.sol";
import {AppChangeVector, AppChangeVectors} from "../utils/AppChangeVectors.sol";
import {AppRegistrationVector, AppRegistrationVectors} from "../utils/AppRegistrationVectors.sol";
import {ChangeablePoolSettings} from "../utils/ChangeablePoolSettings.sol";
import {PrecompileStubs} from "../utils/PrecompileStub.sol";
import {PrecompileVectors} from "../utils/PrecompileVectors.sol";
import {ShieldNoteVector, ShieldNoteVectors} from "../utils/ShieldNoteVectors.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";

contract GhostPoolShieldTest is Test {
    event ShieldQueued(
        uint256 indexed shieldId,
        address indexed depositor,
        address indexed token,
        uint256 amount,
        uint256 appId,
        ShieldQueue.ShieldQuote quote,
        bytes hiddenOwner,
        bytes memo
    );

    uint64 private constant MIN_SHIELD = 100_000;
    uint64 private constant MAX_SHIELD = 100_000_000;
    uint64 private constant POOL_CAP = 5_000_000_000;
    uint16 private constant PROTOCOL_FEE_BPS = 10;
    uint16 private constant APP_FEE_BPS = 30;
    uint256 private constant APP_ID = 1;

    GhostPass private pass;
    ShieldTestToken private token;
    ShieldTestToken private secondToken;
    GhostPool private pool;
    ShieldNoteVector private note;
    address private depositor = makeAddr("depositor");
    IProofVerifier private verifier = IProofVerifier(makeAddr("verifier"));

    function setUp() public {
        AppRegistrationVector[] memory apps = AppRegistrationVectors.read();
        PrecompileStubs.install(
            PrecompileVectors.concat(
                AppRegistrationVectors.asPrecompileVectors(apps),
                AppChangeVectors.asPrecompileVectors(AppChangeVectors.read())
            )
        );
        deployCodeTo("GhostPass.sol:GhostPass", apps[0].ghostPass);
        pass = GhostPass(apps[0].ghostPass);
        vm.prank(apps[0].holder);
        pass.registerApp(apps[0].appName, apps[0].feeRecipient, apps[0].feeBps, apps[0].publicKey, apps[0].signature);
        assertEq(pass.app(APP_ID).feeBps, APP_FEE_BPS);

        token = newToken(ShieldTestToken.Behavior.Standard);
        secondToken = newToken(ShieldTestToken.Behavior.ReturnsNothing);
        pool = newPool(settingsFor(token, secondToken, false));
        note = ShieldNoteVectors.read()[0];
        fund(token, pool);
        fund(secondToken, pool);
    }

    function test_AShieldTakesTheTokensAndWaitsInTheQueue() public {
        vm.expectEmit(address(pool));
        emit ShieldQueued(
            1,
            depositor,
            address(token),
            MIN_SHIELD,
            APP_ID,
            ShieldQueue.ShieldQuote({
                asset: 1, protocolFeeBps: 10, appFeeBps: 30, protocolFee: 100, appFee: 300, netAmount: 99_600
            }),
            note.hiddenOwner,
            note.memo
        );
        uint256 shieldId = shieldAs(depositor, token, MIN_SHIELD, APP_ID, APP_FEE_BPS);

        assertEq(shieldId, 1);
        assertEq(pool.shieldCount(), 1);
        assertEq(token.balanceOf(address(pool)), MIN_SHIELD);
        assertEq(token.balanceOf(depositor), 1_000_000_000 - MIN_SHIELD);
        assertEq(pool.totalValue(), MIN_SHIELD);
        ShieldQueue.Shield memory queued = pool.getShield(shieldId);
        assertEq(queued.depositor, depositor);
        assertEq(queued.token, address(token));
        assertEq(queued.asset, 1);
        assertEq(queued.amount, MIN_SHIELD);
        assertEq(queued.appId, APP_ID);
        assertEq(queued.protocolFeeBps, PROTOCOL_FEE_BPS);
        assertEq(queued.appFeeBps, APP_FEE_BPS);
        assertEq(queued.queuedAt, block.timestamp);
        assertEq(uint8(queued.status), uint8(ShieldQueue.ShieldStatus.Queued));
    }

    function test_TheNetAmountOfTheVectorMemoIsTheAmountMinusBothFees() public view {
        ShieldQueue.ShieldQuote memory quote = pool.quoteShield(address(token), MIN_SHIELD, APP_ID);

        assertEq(quote.asset, note.asset);
        assertEq(quote.protocolFee, 100);
        assertEq(quote.appFee, 300);
        assertEq(quote.netAmount, note.value);
        assertEq(quote.protocolFeeBps, PROTOCOL_FEE_BPS);
        assertEq(quote.appFeeBps, APP_FEE_BPS);
    }

    function test_AShieldWithNoAppPaysOnlyTheProtocolFee() public {
        ShieldQueue.ShieldQuote memory quote = pool.quoteShield(address(token), MAX_SHIELD, 0);
        uint256 shieldId = shieldAs(depositor, token, MAX_SHIELD, 0, 0);

        assertEq(quote.appFee, 0);
        assertEq(quote.protocolFee, 100_000);
        assertEq(quote.netAmount, 99_900_000);
        assertEq(pool.getShield(shieldId).appFeeBps, 0);
    }

    function test_EachApprovedTokenHasItsAsset() public {
        uint256 shieldId = shieldAs(depositor, secondToken, MIN_SHIELD, APP_ID, APP_FEE_BPS);

        assertEq(pool.getShield(shieldId).asset, 2);
        assertEq(secondToken.balanceOf(address(pool)), MIN_SHIELD);
    }

    function test_AFeeChangeAfterShieldDoesNotChangeTheRecordedFees() public {
        ChangeablePoolSettings settings = new ChangeablePoolSettings(address(token), settingsOf(1, 10, false));
        GhostPool changeable = newPool(settings);
        fund(token, changeable);
        vm.prank(depositor);
        uint256 shieldId = changeable.shield(address(token), MIN_SHIELD, note.hiddenOwner, APP_ID, 30, note.memo);

        settings.change(settingsOf(1, 50, false));
        GhostPass.App memory cheaper = pass.app(APP_ID);
        cheaper.feeBps = 5;
        vm.mockCall(address(pass), abi.encodeCall(GhostPass.app, (APP_ID)), abi.encode(cheaper));

        ShieldQueue.Shield memory queued = changeable.getShield(shieldId);
        assertEq(queued.protocolFeeBps, 10);
        assertEq(queued.appFeeBps, 30);
        vm.prank(depositor);
        uint256 later = changeable.shield(address(token), MIN_SHIELD, note.hiddenOwner, APP_ID, 30, note.memo);
        assertEq(changeable.getShield(later).protocolFeeBps, 50);
        assertEq(changeable.getShield(later).appFeeBps, 5);
        assertEq(changeable.getShield(shieldId).protocolFeeBps, 10);
        assertEq(changeable.getShield(shieldId).appFeeBps, 30);
    }

    function test_AShieldUsesTheAppFeeThatGhostPassUsesNow() public {
        AppChangeVector[] memory changes = AppChangeVectors.read();
        uint256 changedAt = block.timestamp;
        changeApp(changes[0]);
        assertEq(pool.quoteShield(address(token), MIN_SHIELD, APP_ID).appFeeBps, 10);

        changeApp(changes[1]);
        vm.warp(changedAt + 24 hours - 1);
        assertEq(pool.quoteShield(address(token), MIN_SHIELD, APP_ID).appFeeBps, 10);
        uint256 early = shieldAs(depositor, token, MIN_SHIELD, APP_ID, 10);
        assertEq(pool.getShield(early).appFeeBps, 10);

        vm.warp(changedAt + 24 hours);
        assertEq(pool.quoteShield(address(token), MIN_SHIELD, APP_ID).appFeeBps, 20);
        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.AppFeeTooHigh.selector, 20, 10));
        shieldAs(depositor, token, MIN_SHIELD, APP_ID, 10);
    }

    function test_AnAmountBelowTheMinimumReverts() public {
        expectShieldRevert(
            abi.encodeWithSelector(ShieldQueue.ShieldTooSmall.selector, MIN_SHIELD - 1, MIN_SHIELD), MIN_SHIELD - 1
        );
        expectShieldRevert(abi.encodeWithSelector(ShieldQueue.ShieldTooSmall.selector, 0, MIN_SHIELD), 0);
    }

    function test_AnAmountAboveThePerShieldCapReverts() public {
        expectShieldRevert(
            abi.encodeWithSelector(ShieldQueue.ShieldTooLarge.selector, MAX_SHIELD + 1, MAX_SHIELD), MAX_SHIELD + 1
        );
        expectShieldRevert(
            abi.encodeWithSelector(ShieldQueue.ShieldTooLarge.selector, type(uint256).max, MAX_SHIELD),
            type(uint256).max
        );
    }

    function test_AShieldAboveThePoolCapReverts() public {
        token.mint(depositor, POOL_CAP);
        secondToken.mint(depositor, POOL_CAP);
        for (uint256 i = 0; i < POOL_CAP / MAX_SHIELD; i++) {
            shieldAs(depositor, i % 2 == 0 ? token : secondToken, MAX_SHIELD, APP_ID, APP_FEE_BPS);
        }
        assertEq(pool.totalValue(), POOL_CAP);

        expectShieldRevert(
            abi.encodeWithSelector(ShieldQueue.PoolCapExceeded.selector, POOL_CAP, MIN_SHIELD, POOL_CAP), MIN_SHIELD
        );
    }

    function test_AShieldWhileShieldsArePausedReverts() public {
        GhostPool paused = newPool(settingsFor(token, secondToken, true));
        fund(token, paused);

        vm.expectRevert(ShieldQueue.ShieldsPaused.selector);
        vm.prank(depositor);
        paused.shield(address(token), MIN_SHIELD, note.hiddenOwner, APP_ID, APP_FEE_BPS, note.memo);
        vm.expectRevert(ShieldQueue.ShieldsPaused.selector);
        paused.quoteShield(address(token), MIN_SHIELD, APP_ID);
    }

    function test_AnAppFeeAboveTheAcceptedMaximumReverts() public {
        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.AppFeeTooHigh.selector, APP_FEE_BPS, APP_FEE_BPS - 1));
        shieldAs(depositor, token, MIN_SHIELD, APP_ID, APP_FEE_BPS - 1);
    }

    function test_AnUnknownAppReverts() public {
        vm.expectRevert(abi.encodeWithSelector(GhostPass.UnknownApp.selector, 7));
        shieldAs(depositor, token, MIN_SHIELD, 7, APP_FEE_BPS);
    }

    function test_ATokenThatIsNotApprovedReverts() public {
        ShieldTestToken other = newToken(ShieldTestToken.Behavior.Standard);
        fund(other, pool);

        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.TokenNotApproved.selector, address(other)));
        shieldAs(depositor, other, MIN_SHIELD, APP_ID, APP_FEE_BPS);
    }

    function test_AMemoWithAWrongLengthReverts() public {
        expectMemoRevert(
            bytes.concat(note.memo, hex"00"), abi.encodeWithSelector(ShieldQueue.InvalidMemoLength.selector, 102)
        );
        expectMemoRevert(truncated(note.memo, 100), abi.encodeWithSelector(ShieldQueue.InvalidMemoLength.selector, 100));
        expectMemoRevert("", abi.encodeWithSelector(ShieldQueue.InvalidMemoLength.selector, 0));
        expectMemoRevert(
            bytes.concat(hex"22", new bytes(1316)), abi.encodeWithSelector(ShieldQueue.InvalidMemoLength.selector, 1317)
        );
    }

    function test_AMemoWithAWrongFormatByteReverts() public {
        bytes memory memo = note.memo;
        memo[0] = 0x22;
        expectMemoRevert(memo, abi.encodeWithSelector(ShieldQueue.InvalidMemoFormat.selector, bytes1(0x22)));
        memo[0] = 0x00;
        expectMemoRevert(memo, abi.encodeWithSelector(ShieldQueue.InvalidMemoFormat.selector, bytes1(0x00)));
    }

    function test_AHiddenOwnerThatIsNotA48ByteDigestReverts() public {
        expectHiddenOwnerRevert(truncated(note.hiddenOwner, 47));
        expectHiddenOwnerRevert(bytes.concat(note.hiddenOwner, hex"00"));
        bytes memory nonCanonical = note.hiddenOwner;
        nonCanonical[44] = 0x01;
        nonCanonical[45] = 0x00;
        nonCanonical[46] = 0x00;
        nonCanonical[47] = 0x7f;
        expectHiddenOwnerRevert(nonCanonical);
    }

    function test_AHiddenOwnerWithTheLargestCanonicalWordsIsAccepted() public {
        bytes memory largest = new bytes(48);
        for (uint256 i = 0; i < 12; i++) {
            largest[i * 4] = 0x00;
            largest[i * 4 + 1] = 0x00;
            largest[i * 4 + 2] = 0x00;
            largest[i * 4 + 3] = 0x7f;
        }
        vm.prank(depositor);
        uint256 shieldId = pool.shield(address(token), MIN_SHIELD, largest, APP_ID, APP_FEE_BPS, note.memo);

        assertEq(shieldId, 1);
    }

    function test_ATokenThatReturnsFalseReverts() public {
        ShieldTestToken failing = newToken(ShieldTestToken.Behavior.ReturnsFalse);
        GhostPool failingPool = newPool(settingsFor(failing, secondToken, false));
        fund(failing, failingPool);

        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.TokenTransferFailed.selector, address(failing)));
        vm.prank(depositor);
        failingPool.shield(address(failing), MIN_SHIELD, note.hiddenOwner, APP_ID, APP_FEE_BPS, note.memo);
    }

    function test_ATokenThatDeliversLessThanTheAmountReverts() public {
        ShieldTestToken taxed = newToken(ShieldTestToken.Behavior.TakesAFee);
        GhostPool taxedPool = newPool(settingsFor(taxed, secondToken, false));
        fund(taxed, taxedPool);

        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.TokenAmountMismatch.selector, MIN_SHIELD, MIN_SHIELD - 1));
        vm.prank(depositor);
        taxedPool.shield(address(taxed), MIN_SHIELD, note.hiddenOwner, APP_ID, APP_FEE_BPS, note.memo);
    }

    function test_AnUnknownShieldReverts() public {
        vm.expectRevert(abi.encodeWithSelector(ShieldQueue.UnknownShield.selector, 1));
        pool.getShield(1);
    }

    function test_ThePoolIsWiredToItsSettingsGhostPassAndVerifier() public view {
        assertEq(address(pool.ghostPass()), address(pass));
        assertEq(address(pool.proofVerifier()), address(verifier));
    }

    function test_AZeroAddressInTheConstructorReverts() public {
        IPoolSettings settings = pool.settings();
        vm.expectRevert(PoolBase.ZeroAddress.selector);
        new GhostPool(IPoolSettings(address(0)), pass, verifier);
        vm.expectRevert(PoolBase.ZeroAddress.selector);
        new GhostPool(settings, GhostPass(address(0)), verifier);
        vm.expectRevert(PoolBase.ZeroAddress.selector);
        new GhostPool(settings, pass, IProofVerifier(address(0)));
    }

    function newToken(ShieldTestToken.Behavior behavior) private returns (ShieldTestToken) {
        return new ShieldTestToken(6, behavior);
    }

    function newPool(IPoolSettings settings) private returns (GhostPool) {
        return new GhostPool(settings, pass, verifier);
    }

    function settingsFor(ShieldTestToken first, ShieldTestToken second, bool shieldsPaused)
        private
        returns (FixedPoolSettings)
    {
        address[] memory tokens = new address[](2);
        tokens[0] = address(first);
        tokens[1] = address(second);
        return new FixedPoolSettings(
            tokens,
            MIN_SHIELD,
            MAX_SHIELD,
            POOL_CAP,
            PROTOCOL_FEE_BPS,
            shieldsPaused,
            ScreeningSettings({
                screenerKeyHash: keccak256("screener"),
                refundDelay: 24 hours,
                protocolFeeRecipient: makeAddr("treasury")
            })
        );
    }

    function settingsOf(uint32 asset, uint16 protocolFeeBps, bool shieldsPaused)
        private
        pure
        returns (PoolSettings memory)
    {
        return PoolSettings({
            shieldsPaused: shieldsPaused,
            asset: asset,
            protocolFeeBps: protocolFeeBps,
            minShield: MIN_SHIELD,
            maxShield: MAX_SHIELD,
            poolCap: POOL_CAP
        });
    }

    function fund(ShieldTestToken fundedToken, GhostPool spender) private {
        fundedToken.mint(depositor, 1_000_000_000);
        vm.prank(depositor);
        fundedToken.approve(address(spender), type(uint256).max);
    }

    function shieldAs(address from, ShieldTestToken shieldToken, uint256 amount, uint256 appId, uint16 maxAppFeeBps)
        private
        returns (uint256)
    {
        vm.prank(from);
        return pool.shield(address(shieldToken), amount, note.hiddenOwner, appId, maxAppFeeBps, note.memo);
    }

    function changeApp(AppChangeVector memory change) private {
        pass.changeApp(
            change.appId, change.nonce, change.feeRecipient, change.feeBps, change.publicKey, change.signature
        );
    }

    function expectShieldRevert(bytes memory reason, uint256 amount) private {
        vm.expectRevert(reason);
        shieldAs(depositor, token, amount, APP_ID, APP_FEE_BPS);
        vm.expectRevert(reason);
        pool.quoteShield(address(token), amount, APP_ID);
    }

    function expectMemoRevert(bytes memory memo, bytes memory reason) private {
        vm.expectRevert(reason);
        vm.prank(depositor);
        pool.shield(address(token), MIN_SHIELD, note.hiddenOwner, APP_ID, APP_FEE_BPS, memo);
    }

    function expectHiddenOwnerRevert(bytes memory hiddenOwner) private {
        vm.expectRevert(ShieldQueue.InvalidHiddenOwner.selector);
        vm.prank(depositor);
        pool.shield(address(token), MIN_SHIELD, hiddenOwner, APP_ID, APP_FEE_BPS, note.memo);
    }

    function truncated(bytes memory data, uint256 length) private pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i = 0; i < length; i++) {
            out[i] = data[i];
        }
    }
}
