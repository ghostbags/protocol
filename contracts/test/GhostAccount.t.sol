// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {AccountCall, GhostAccount} from "../src/GhostAccount.sol";
import {TestToken} from "../src/testnet/TestToken.sol";
import {AccountExecuteVector, AccountExecuteVectors} from "./utils/AccountExecuteVectors.sol";
import {PrecompileStubs} from "./utils/PrecompileStub.sol";

contract GhostAccountTest is Test {
    event Executed(uint256 indexed nonce, address indexed to, uint256 value, bytes32 dataHash);

    uint256 private constant TOKEN_CALL = 0;
    uint256 private constant NATIVE_CALL = 1;
    uint256 private constant OTHER_KEY_CALL = 2;
    address private constant RECEIVER = 0x00000000000000000000000000000000000B0b01;

    AccountExecuteVector[] private vectors;
    GhostAccount private account;
    TestToken private token;

    function setUp() public {
        AccountExecuteVector[] memory read = AccountExecuteVectors.read();
        for (uint256 i = 0; i < read.length; i++) {
            vectors.push(read[i]);
        }
        PrecompileStubs.install(AccountExecuteVectors.asPrecompileVectors(read));
        account = deployAccount(vectors[TOKEN_CALL].account, vectors[TOKEN_CALL].publicKeyHash);
        deployCodeTo("TestToken.sol:TestToken", vectors[TOKEN_CALL].to);
        token = TestToken(vectors[TOKEN_CALL].to);
        token.mint(address(account), 1_000_000);
    }

    function deployAccount(address location, bytes32 publicKeyHash) private returns (GhostAccount) {
        deployCodeTo("GhostAccount.sol:GhostAccount", abi.encode(publicKeyHash), location);
        return GhostAccount(payable(location));
    }

    function callOf(AccountExecuteVector memory vector) private pure returns (AccountCall memory) {
        return AccountCall({to: vector.to, value: vector.value, data: vector.data});
    }

    function execute(AccountExecuteVector memory vector) private returns (bytes memory) {
        return account.execute(callOf(vector), vector.nonce, vector.signature);
    }

    function test_VectorsAreForThisChain() public view {
        for (uint256 i = 0; i < vectors.length; i++) {
            assertEq(vectors[i].chainId, block.chainid, vectors[i].name);
        }
    }

    function test_ComputesTheExecuteDigestOfTheVectors() public {
        for (uint256 i = 0; i < vectors.length; i++) {
            AccountExecuteVector memory vector = vectors[i];
            GhostAccount deployed =
                vector.account == address(account) ? account : deployAccount(vector.account, vector.publicKeyHash);
            assertEq(deployed.executeDigest(callOf(vector), vector.nonce), vector.digest, vector.name);
            assertEq(keccak256(vector.encoded), vector.digest, vector.name);
            assertEq(deployed.publicKeyHash(), keccak256(vector.publicKey), vector.name);
        }
    }

    function test_ASignedCallSendsTokensAndUsesTheNonce() public {
        AccountExecuteVector memory vector = vectors[TOKEN_CALL];

        vm.expectEmit(address(account));
        emit Executed(0, vector.to, 0, keccak256(vector.data));
        bytes memory result = execute(vector);

        assertEq(abi.decode(result, (bool)), true);
        assertEq(token.balanceOf(RECEIVER), 250_000);
        assertEq(token.balanceOf(address(account)), 750_000);
        assertEq(account.nonce(), 1);
    }

    function test_SignedCallsRunInNonceOrder() public {
        vm.deal(address(account), 1);

        execute(vectors[TOKEN_CALL]);
        execute(vectors[NATIVE_CALL]);

        assertEq(RECEIVER.balance, 1);
        assertEq(account.nonce(), 2);
    }

    function test_AnySenderCanSubmitASignedCall() public {
        vm.prank(makeAddr("anyone"));
        execute(vectors[TOKEN_CALL]);

        assertEq(token.balanceOf(RECEIVER), 250_000);
    }

    function test_AReplayedCallReverts() public {
        execute(vectors[TOKEN_CALL]);

        vm.expectRevert(abi.encodeWithSelector(GhostAccount.WrongNonce.selector, 1, 0));
        execute(vectors[TOKEN_CALL]);
    }

    function test_ACallWithALaterNonceReverts() public {
        vm.expectRevert(abi.encodeWithSelector(GhostAccount.WrongNonce.selector, 0, 1));
        execute(vectors[NATIVE_CALL]);
    }

    function test_AChangedReceiverValueOrDataReverts() public {
        AccountExecuteVector memory vector = vectors[TOKEN_CALL];
        vm.deal(address(account), 1);
        AccountCall[3] memory changed = [
            AccountCall({to: RECEIVER, value: vector.value, data: vector.data}),
            AccountCall({to: vector.to, value: 1, data: vector.data}),
            AccountCall({
                to: vector.to, value: vector.value, data: abi.encodeCall(TestToken.transfer, (RECEIVER, 250_001))
            })
        ];

        for (uint256 i = 0; i < changed.length; i++) {
            vm.expectRevert(GhostAccount.InvalidSignature.selector);
            account.execute(changed[i], vector.nonce, vector.signature);
        }
        assertEq(account.nonce(), 0);
    }

    function test_ASignatureOfAnotherNonceReverts() public {
        execute(vectors[TOKEN_CALL]);
        AccountExecuteVector memory vector = vectors[NATIVE_CALL];

        vm.expectRevert(GhostAccount.InvalidSignature.selector);
        account.execute(callOf(vector), 1, vectors[TOKEN_CALL].signature);
    }

    function test_AChangedSignatureByteReverts() public {
        AccountExecuteVector memory vector = vectors[TOKEN_CALL];
        bytes memory mlDsaSignature = vector.mlDsaSignature;
        mlDsaSignature[100] = bytes1(uint8(mlDsaSignature[100]) ^ 1);

        vm.expectRevert(GhostAccount.InvalidSignature.selector);
        account.execute(callOf(vector), 0, abi.encode(vector.publicKey, mlDsaSignature));
    }

    function test_ASignatureOfAnotherKeyReverts() public {
        AccountExecuteVector memory other = vectors[OTHER_KEY_CALL];

        vm.expectRevert(
            abi.encodeWithSelector(
                GhostAccount.WrongPublicKey.selector, account.publicKeyHash(), keccak256(other.publicKey)
            )
        );
        account.execute(callOf(other), 0, other.signature);
    }

    function test_ASignatureForAnotherAccountReverts() public {
        AccountExecuteVector memory vector = vectors[TOKEN_CALL];
        GhostAccount copy = deployAccount(vectors[OTHER_KEY_CALL].account, vector.publicKeyHash);
        token.mint(address(copy), 1_000_000);

        vm.expectRevert(GhostAccount.InvalidSignature.selector);
        copy.execute(callOf(vector), 0, vector.signature);
    }

    function test_ASignatureForAnotherChainReverts() public {
        vm.chainId(196);

        vm.expectRevert(GhostAccount.InvalidSignature.selector);
        execute(vectors[TOKEN_CALL]);
    }

    function test_AFailingCallRevertsAndKeepsTheNonce() public {
        vm.store(address(token), keccak256(abi.encode(address(account), uint256(1))), bytes32(0));

        vm.expectRevert(
            abi.encodeWithSelector(
                GhostAccount.CallFailed.selector,
                abi.encodeWithSelector(TestToken.InsufficientBalance.selector, 0, 250_000)
            )
        );
        execute(vectors[TOKEN_CALL]);
        assertEq(account.nonce(), 0);
    }

    function test_TheAccountTakesNativeTokens() public {
        vm.deal(address(this), 5);

        (bool sent,) = payable(address(account)).call{value: 5}("");

        assertTrue(sent);
        assertEq(address(account).balance, 5);
    }
}
