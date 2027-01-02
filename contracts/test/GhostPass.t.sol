// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {GhostPass} from "../src/GhostPass.sol";
import {AppRegistrationVector, AppRegistrationVectors} from "./utils/AppRegistrationVectors.sol";
import {PrecompileStubs} from "./utils/PrecompileStub.sol";

contract GhostPassTest is Test {
    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Locked(uint256 tokenId);
    event AppRegistered(
        uint256 indexed appId,
        address indexed holder,
        address feeRecipient,
        uint16 feeBps,
        bytes32 publicKeyHash,
        string name
    );

    uint256 private constant FULL_FEE = 0;
    uint256 private constant ZERO_FEE = 1;
    uint256 private constant FEE_OVER_LIMIT = 2;
    uint256 private constant REUSED_KEY = 3;

    AppRegistrationVector[] private vectors;
    GhostPass private pass;

    function setUp() public {
        AppRegistrationVector[] memory read = AppRegistrationVectors.read();
        for (uint256 i = 0; i < read.length; i++) {
            vectors.push(read[i]);
        }
        PrecompileStubs.install(AppRegistrationVectors.asPrecompileVectors(read));
        deployCodeTo("GhostPass.sol:GhostPass", vectors[FULL_FEE].ghostPass);
        pass = GhostPass(vectors[FULL_FEE].ghostPass);
    }

    function test_VectorsAreForThisChainAndGhostPass() public view {
        for (uint256 i = 0; i < vectors.length; i++) {
            assertEq(vectors[i].chainId, block.chainid, vectors[i].name);
            assertEq(vectors[i].ghostPass, address(pass), vectors[i].name);
        }
    }

    function test_ComputesTheRegistrationDigestOfTheVectors() public view {
        for (uint256 i = 0; i < vectors.length; i++) {
            AppRegistrationVector memory vector = vectors[i];
            assertEq(vector.nonce, pass.REGISTRATION_NONCE(), vector.name);
            assertEq(
                pass.registrationDigest(vector.holder, vector.appName, vector.feeRecipient, vector.feeBps),
                vector.digest,
                vector.name
            );
            assertEq(keccak256(vector.encoded), vector.digest, vector.name);
        }
    }

    function test_AGoodSignatureMintsAGhostPassWithANewAppId() public {
        AppRegistrationVector memory vector = vectors[FULL_FEE];

        vm.expectEmit(address(pass));
        emit Transfer(address(0), vector.holder, 1);
        vm.expectEmit(address(pass));
        emit Locked(1);
        vm.expectEmit(address(pass));
        emit AppRegistered(1, vector.holder, vector.feeRecipient, 30, vector.publicKeyHash, vector.appName);
        uint256 appId = register(vector);

        assertEq(appId, 1);
        assertEq(pass.ownerOf(1), vector.holder);
        assertEq(pass.balanceOf(vector.holder), 1);
        assertTrue(pass.locked(1));
        GhostPass.App memory app = pass.app(1);
        assertEq(app.name, vector.appName);
        assertEq(app.feeRecipient, vector.feeRecipient);
        assertEq(app.feeBps, 30);
        assertEq(app.publicKeyHash, vector.publicKeyHash);
        assertEq(app.nonce, 1);
        assertEq(pass.appIdOfPublicKeyHash(vector.publicKeyHash), 1);
        assertEq(pass.appCount(), 1);
    }

    function test_EachAppGetsTheNextAppId() public {
        assertEq(register(vectors[FULL_FEE]), 1);
        assertEq(register(vectors[ZERO_FEE]), 2);
        assertEq(pass.app(2).feeBps, 0);
        assertEq(pass.ownerOf(2), vectors[ZERO_FEE].holder);
        assertEq(pass.appCount(), 2);
    }

    function test_AChangedByteInTheSignatureReverts() public {
        AppRegistrationVector memory vector = vectors[FULL_FEE];
        uint256[3] memory positions = [uint256(0), vector.signature.length / 2, vector.signature.length - 1];
        for (uint256 i = 0; i < positions.length; i++) {
            vm.prank(vector.holder);
            vm.expectRevert(GhostPass.InvalidSignature.selector);
            pass.registerApp(
                vector.appName,
                vector.feeRecipient,
                vector.feeBps,
                vector.publicKey,
                flipped(vector.signature, positions[i])
            );
        }
        assertEq(pass.appCount(), 0);
    }

    function test_AChangedByteInThePublicKeyReverts() public {
        AppRegistrationVector memory vector = vectors[FULL_FEE];
        vm.prank(vector.holder);
        vm.expectRevert(GhostPass.InvalidSignature.selector);
        pass.registerApp(
            vector.appName, vector.feeRecipient, vector.feeBps, flipped(vector.publicKey, 7), vector.signature
        );
    }

    function test_TheSignatureCoversEveryField() public {
        AppRegistrationVector memory vector = vectors[FULL_FEE];
        vm.startPrank(vector.holder);
        vm.expectRevert(GhostPass.InvalidSignature.selector);
        pass.registerApp("Other Wallet", vector.feeRecipient, vector.feeBps, vector.publicKey, vector.signature);
        vm.expectRevert(GhostPass.InvalidSignature.selector);
        pass.registerApp(vector.appName, address(0xBEEF), vector.feeBps, vector.publicKey, vector.signature);
        vm.expectRevert(GhostPass.InvalidSignature.selector);
        pass.registerApp(vector.appName, vector.feeRecipient, 29, vector.publicKey, vector.signature);
        vm.stopPrank();
    }

    function test_AnotherSenderCannotUseTheSignature() public {
        AppRegistrationVector memory vector = vectors[FULL_FEE];
        vm.prank(address(0xBAD));
        vm.expectRevert(GhostPass.InvalidSignature.selector);
        pass.registerApp(vector.appName, vector.feeRecipient, vector.feeBps, vector.publicKey, vector.signature);
    }

    function test_AWrongLengthPublicKeyOrSignatureReverts() public {
        AppRegistrationVector memory vector = vectors[FULL_FEE];
        vm.startPrank(vector.holder);
        vm.expectRevert(GhostPass.InvalidSignature.selector);
        pass.registerApp(vector.appName, vector.feeRecipient, vector.feeBps, "", vector.signature);
        vm.expectRevert(GhostPass.InvalidSignature.selector);
        pass.registerApp(vector.appName, vector.feeRecipient, vector.feeBps, vector.publicKey, "");
        vm.stopPrank();
    }

    function test_AFeeOf31BasisPointsReverts() public {
        AppRegistrationVector memory vector = vectors[FEE_OVER_LIMIT];
        assertEq(vector.feeBps, 31);
        vm.prank(vector.holder);
        vm.expectRevert(abi.encodeWithSelector(GhostPass.FeeTooHigh.selector, 31, 30));
        pass.registerApp(vector.appName, vector.feeRecipient, vector.feeBps, vector.publicKey, vector.signature);
        assertEq(pass.MAX_FEE_BPS(), 30);
    }

    function test_AZeroFeeRecipientReverts() public {
        AppRegistrationVector memory vector = vectors[FULL_FEE];
        vm.prank(vector.holder);
        vm.expectRevert(GhostPass.ZeroFeeRecipient.selector);
        pass.registerApp(vector.appName, address(0), vector.feeBps, vector.publicKey, vector.signature);
    }

    function test_APublicKeyRegistersOnlyOneApp() public {
        register(vectors[FULL_FEE]);
        AppRegistrationVector memory vector = vectors[REUSED_KEY];
        vm.prank(vector.holder);
        vm.expectRevert(abi.encodeWithSelector(GhostPass.PublicKeyAlreadyRegistered.selector, 1));
        pass.registerApp(vector.appName, vector.feeRecipient, vector.feeBps, vector.publicKey, vector.signature);
    }

    function test_TheGhostPassCannotBeTransferred() public {
        AppRegistrationVector memory vector = vectors[FULL_FEE];
        register(vector);
        address other = address(0xCAFE);

        vm.startPrank(vector.holder);
        vm.expectRevert(GhostPass.Soulbound.selector);
        pass.transferFrom(vector.holder, other, 1);
        vm.expectRevert(GhostPass.Soulbound.selector);
        pass.safeTransferFrom(vector.holder, other, 1);
        vm.expectRevert(GhostPass.Soulbound.selector);
        pass.safeTransferFrom(vector.holder, other, 1, "");
        vm.expectRevert(GhostPass.Soulbound.selector);
        pass.approve(other, 1);
        vm.expectRevert(GhostPass.Soulbound.selector);
        pass.setApprovalForAll(other, true);
        vm.stopPrank();

        assertEq(pass.ownerOf(1), vector.holder);
        assertEq(pass.balanceOf(other), 0);
        assertEq(pass.getApproved(1), address(0));
        assertFalse(pass.isApprovedForAll(vector.holder, other));
        assertTrue(pass.locked(1));
    }

    function test_SupportsErc721AndErc5192() public view {
        assertTrue(pass.supportsInterface(0x01ffc9a7));
        assertTrue(pass.supportsInterface(0x80ac58cd));
        assertTrue(pass.supportsInterface(0xb45a3c0e));
        assertFalse(pass.supportsInterface(0xffffffff));
        assertEq(pass.name(), "GhostPass");
        assertEq(pass.symbol(), "GPASS");
    }

    function test_AnUnknownAppIdReverts() public {
        vm.expectRevert(abi.encodeWithSelector(GhostPass.UnknownApp.selector, 1));
        pass.ownerOf(1);
        vm.expectRevert(abi.encodeWithSelector(GhostPass.UnknownApp.selector, 1));
        pass.locked(1);
        vm.expectRevert(abi.encodeWithSelector(GhostPass.UnknownApp.selector, 1));
        pass.app(1);
        vm.expectRevert(abi.encodeWithSelector(GhostPass.UnknownApp.selector, 1));
        pass.getApproved(1);
        vm.expectRevert(GhostPass.ZeroAddress.selector);
        pass.balanceOf(address(0));
    }

    function register(AppRegistrationVector memory vector) private returns (uint256) {
        vm.prank(vector.holder);
        return pass.registerApp(vector.appName, vector.feeRecipient, vector.feeBps, vector.publicKey, vector.signature);
    }

    function flipped(bytes memory input, uint256 index) private pure returns (bytes memory changed) {
        changed = bytes.concat(input);
        changed[index] = changed[index] ^ 0x01;
    }
}
