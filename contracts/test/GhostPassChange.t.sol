// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {GhostPass} from "../src/GhostPass.sol";
import {AppChangeVector, AppChangeVectors} from "./utils/AppChangeVectors.sol";
import {AppRegistrationVector, AppRegistrationVectors} from "./utils/AppRegistrationVectors.sol";
import {PrecompileVector, PrecompileVectors} from "./utils/PrecompileVectors.sol";
import {PrecompileStubs} from "./utils/PrecompileStub.sol";

contract GhostPassChangeTest is Test {
    event AppChanged(uint256 indexed appId, uint64 nonce, address feeRecipient, uint16 feeBps, uint64 feeEffectiveAt);

    uint256 private constant APP_ONE = 0;
    uint256 private constant APP_TWO = 1;

    uint256 private constant LOWER = 0;
    uint256 private constant RAISE = 1;
    uint256 private constant MOVE_BACK = 2;
    uint256 private constant LOWER_AGAIN = 3;
    uint256 private constant OVER_LIMIT = 4;
    uint256 private constant OTHER_KEY = 5;

    uint256 private constant START = 1_800_000_000;

    AppRegistrationVector[] private registrations;
    AppChangeVector[] private changes;
    GhostPass private pass;

    function setUp() public {
        AppRegistrationVector[] memory readRegistrations = AppRegistrationVectors.read();
        AppChangeVector[] memory readChanges = AppChangeVectors.read();
        for (uint256 i = 0; i < readRegistrations.length; i++) {
            registrations.push(readRegistrations[i]);
        }
        for (uint256 i = 0; i < readChanges.length; i++) {
            changes.push(readChanges[i]);
        }
        PrecompileStubs.install(
            PrecompileVectors.concat(
                AppRegistrationVectors.asPrecompileVectors(readRegistrations),
                AppChangeVectors.asPrecompileVectors(readChanges)
            )
        );
        deployCodeTo("GhostPass.sol:GhostPass", changes[LOWER].ghostPass);
        pass = GhostPass(changes[LOWER].ghostPass);
        vm.warp(START);
        register(registrations[APP_ONE]);
    }

    function test_VectorsAreForThisChainGhostPassAndApp() public view {
        for (uint256 i = 0; i < changes.length; i++) {
            assertEq(changes[i].chainId, block.chainid, changes[i].name);
            assertEq(changes[i].ghostPass, address(pass), changes[i].name);
            assertEq(changes[i].appId, 1, changes[i].name);
        }
    }

    function test_ComputesTheChangeDigestOfTheVectors() public view {
        for (uint256 i = 0; i < changes.length; i++) {
            AppChangeVector memory vector = changes[i];
            assertEq(
                pass.changeDigest(vector.appId, vector.feeRecipient, vector.feeBps, vector.nonce),
                vector.digest,
                vector.name
            );
            assertEq(keccak256(vector.encoded), vector.digest, vector.name);
        }
    }

    function test_AFeeDecreaseIsUsedAtOnce() public {
        vm.expectEmit(address(pass));
        emit AppChanged(1, 1, changes[LOWER].feeRecipient, 10, uint64(START));
        change(changes[LOWER]);

        GhostPass.App memory app = pass.app(1);
        assertEq(app.feeBps, 10);
        assertEq(app.feeRecipient, changes[LOWER].feeRecipient);
        assertEq(app.nonce, 2);
        assertNoPendingIncrease();
    }

    function test_AFeeIncreaseIsNotUsedBefore24Hours() public {
        change(changes[LOWER]);
        vm.expectEmit(address(pass));
        emit AppChanged(1, 2, changes[RAISE].feeRecipient, 20, uint64(START + 24 hours));
        change(changes[RAISE]);

        assertEq(pass.app(1).feeBps, 10);
        assertEq(pass.app(1).feeRecipient, changes[RAISE].feeRecipient);
        assertEq(pass.app(1).nonce, 3);
        GhostPass.PendingFeeIncrease memory pending = pass.pendingFeeIncrease(1);
        assertEq(pending.feeBps, 20);
        assertEq(pending.effectiveAt, START + 24 hours);

        vm.warp(START + 24 hours - 1);
        assertEq(pass.app(1).feeBps, 10);

        vm.warp(START + 24 hours);
        assertEq(pass.app(1).feeBps, 20);
        assertNoPendingIncrease();
    }

    function test_ARecipientChangeIsUsedAtOnceAndKeepsThePendingIncrease() public {
        change(changes[LOWER]);
        change(changes[RAISE]);
        vm.warp(START + 1 hours);

        vm.expectEmit(address(pass));
        emit AppChanged(1, 3, changes[MOVE_BACK].feeRecipient, 20, uint64(START + 24 hours));
        change(changes[MOVE_BACK]);

        assertEq(pass.app(1).feeRecipient, changes[MOVE_BACK].feeRecipient);
        assertEq(pass.app(1).feeBps, 10);
        assertEq(pass.pendingFeeIncrease(1).effectiveAt, START + 24 hours);
        vm.warp(START + 24 hours);
        assertEq(pass.app(1).feeBps, 20);
    }

    function test_AChangeAfterTheIncreaseIsUsedStartsFromTheIncreasedFee() public {
        change(changes[LOWER]);
        change(changes[RAISE]);
        vm.warp(START + 24 hours);

        vm.expectEmit(address(pass));
        emit AppChanged(1, 3, changes[MOVE_BACK].feeRecipient, 20, uint64(START + 24 hours));
        change(changes[MOVE_BACK]);

        assertEq(pass.app(1).feeBps, 20);
        assertNoPendingIncrease();
    }

    function test_ADecreaseCancelsThePendingIncrease() public {
        change(changes[LOWER]);
        change(changes[RAISE]);

        change(changes[LOWER_AGAIN]);

        assertEq(pass.app(1).feeBps, 5);
        assertNoPendingIncrease();
        vm.warp(START + 30 days);
        assertEq(pass.app(1).feeBps, 5);
    }

    function test_AReplayedChangeReverts() public {
        change(changes[LOWER]);

        vm.expectRevert(abi.encodeWithSelector(GhostPass.WrongNonce.selector, 1, 1, 2));
        change(changes[LOWER]);
    }

    function test_AChangeWithALaterNonceReverts() public {
        vm.expectRevert(abi.encodeWithSelector(GhostPass.WrongNonce.selector, 1, 2, 1));
        change(changes[RAISE]);
    }

    function test_AChangeSignedByAnotherAppKeyRevertsAlsoFromTheHolderWallet() public {
        register(registrations[APP_TWO]);
        AppChangeVector memory vector = changes[OTHER_KEY];
        assertEq(pass.appIdOfPublicKeyHash(vector.publicKeyHash), 2);

        vm.expectRevert(abi.encodeWithSelector(GhostPass.WrongAppKey.selector, 1));
        changeFrom(registrations[APP_ONE].holder, vector, vector.publicKey, vector.signature);

        vm.expectRevert(GhostPass.InvalidSignature.selector);
        changeFrom(registrations[APP_ONE].holder, vector, registrations[APP_ONE].publicKey, vector.signature);
    }

    function test_AChangedByteInTheSignatureReverts() public {
        AppChangeVector memory vector = changes[LOWER];
        uint256[3] memory positions = [uint256(0), vector.signature.length / 2, vector.signature.length - 1];
        for (uint256 i = 0; i < positions.length; i++) {
            vm.expectRevert(GhostPass.InvalidSignature.selector);
            changeFrom(vector.feeRecipient, vector, vector.publicKey, flipped(vector.signature, positions[i]));
        }
    }

    function test_TheSignatureCoversTheFeeAndTheRecipient() public {
        AppChangeVector memory vector = changes[LOWER];

        vm.expectRevert(GhostPass.InvalidSignature.selector);
        pass.changeApp(1, vector.nonce, vector.feeRecipient, 9, vector.publicKey, vector.signature);

        vm.expectRevert(GhostPass.InvalidSignature.selector);
        pass.changeApp(1, vector.nonce, address(0xbad), vector.feeBps, vector.publicKey, vector.signature);
    }

    function test_AnyAccountCanSendASignedChange() public {
        vm.prank(address(0xcafe));
        pass.changeApp(
            1,
            changes[LOWER].nonce,
            changes[LOWER].feeRecipient,
            changes[LOWER].feeBps,
            changes[LOWER].publicKey,
            changes[LOWER].signature
        );

        assertEq(pass.app(1).feeBps, 10);
        assertEq(pass.ownerOf(1), registrations[APP_ONE].holder);
    }

    function test_AFeeOf31BasisPointsReverts() public {
        vm.expectRevert(abi.encodeWithSelector(GhostPass.FeeTooHigh.selector, 31, 30));
        change(changes[OVER_LIMIT]);
    }

    function test_AZeroFeeRecipientReverts() public {
        AppChangeVector memory vector = changes[LOWER];

        vm.expectRevert(GhostPass.ZeroFeeRecipient.selector);
        pass.changeApp(1, vector.nonce, address(0), vector.feeBps, vector.publicKey, vector.signature);
    }

    function test_AChangeOfAnUnknownAppReverts() public {
        AppChangeVector memory vector = changes[LOWER];

        vm.expectRevert(abi.encodeWithSelector(GhostPass.UnknownApp.selector, 7));
        pass.changeApp(7, 1, vector.feeRecipient, vector.feeBps, vector.publicKey, vector.signature);
        vm.expectRevert(abi.encodeWithSelector(GhostPass.UnknownApp.selector, 7));
        pass.pendingFeeIncrease(7);
    }

    function register(AppRegistrationVector memory vector) private {
        vm.prank(vector.holder);
        pass.registerApp(vector.appName, vector.feeRecipient, vector.feeBps, vector.publicKey, vector.signature);
    }

    function change(AppChangeVector memory vector) private {
        changeFrom(registrations[APP_ONE].holder, vector, vector.publicKey, vector.signature);
    }

    function changeFrom(address sender, AppChangeVector memory vector, bytes memory publicKey, bytes memory signature)
        private
    {
        vm.prank(sender);
        pass.changeApp(vector.appId, vector.nonce, vector.feeRecipient, vector.feeBps, publicKey, signature);
    }

    function assertNoPendingIncrease() private view {
        GhostPass.PendingFeeIncrease memory pending = pass.pendingFeeIncrease(1);
        assertEq(pending.feeBps, 0);
        assertEq(pending.effectiveAt, 0);
    }

    function flipped(bytes memory input, uint256 index) private pure returns (bytes memory changed) {
        changed = bytes.concat(input);
        changed[index] = changed[index] ^ 0x01;
    }
}
