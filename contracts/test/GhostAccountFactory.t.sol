// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {AccountCall, GhostAccount} from "../src/GhostAccount.sol";
import {GhostAccountFactory} from "../src/GhostAccountFactory.sol";
import {TestToken} from "../src/testnet/TestToken.sol";
import {AccountExecuteVector, AccountExecuteVectors} from "./utils/AccountExecuteVectors.sol";
import {PrecompileStubs} from "./utils/PrecompileStub.sol";

contract GhostAccountFactoryTest is Test {
    event AccountDeployed(address indexed account, bytes32 indexed publicKeyHash);

    address private constant RECEIVER = 0x00000000000000000000000000000000000B0b01;

    GhostAccountFactory private factory;
    TestToken private token;
    AccountExecuteVector private vector;

    function setUp() public {
        AccountExecuteVector[] memory read = AccountExecuteVectors.read();
        vector = read[0];
        PrecompileStubs.install(AccountExecuteVectors.asPrecompileVectors(read));
        factory = new GhostAccountFactory();
        token = new TestToken();
    }

    function acceptOnStub(bytes memory mlDsaSignature, bytes32 digest) private {
        bytes32 inputHash = keccak256(bytes.concat(vector.publicKey, mlDsaSignature, digest));
        vm.store(PrecompileStubs.ML_DSA_65, keccak256(abi.encode(inputHash, uint256(0))), bytes32(uint256(1)));
    }

    function test_TheAddressIsTheCreate2AddressOfThePublicKeyHash() public view {
        bytes32 initCodeHash =
            keccak256(bytes.concat(type(GhostAccount).creationCode, abi.encode(vector.publicKeyHash)));

        assertEq(
            factory.accountAddress(vector.publicKeyHash),
            vm.computeCreate2Address(vector.publicKeyHash, initCodeHash, address(factory))
        );
        assertEq(factory.accountInitCodeHash(vector.publicKeyHash), initCodeHash);
    }

    function test_AnotherKeyHasAnotherAddress() public view {
        assertNotEq(factory.accountAddress(vector.publicKeyHash), factory.accountAddress(keccak256("other key")));
    }

    function test_AnySenderDeploysTheAccountAtItsAddress() public {
        address expected = factory.accountAddress(vector.publicKeyHash);

        vm.expectEmit(address(factory));
        emit AccountDeployed(expected, vector.publicKeyHash);
        vm.prank(makeAddr("anyone"));
        GhostAccount account = factory.deploy(vector.publicKeyHash);

        assertEq(address(account), expected);
        assertEq(account.publicKeyHash(), vector.publicKeyHash);
        assertEq(account.nonce(), 0);
    }

    function test_ASecondDeployReverts() public {
        GhostAccount account = factory.deploy(vector.publicKeyHash);

        vm.expectRevert(abi.encodeWithSelector(GhostAccountFactory.AccountAlreadyDeployed.selector, address(account)));
        factory.deploy(vector.publicKeyHash);
    }

    function test_TokensSentBeforeTheDeployCanBeSpentAfterIt() public {
        address expected = factory.accountAddress(vector.publicKeyHash);
        token.mint(expected, 400_000);
        vm.deal(expected, 3);
        assertEq(expected.code.length, 0);

        GhostAccount account = factory.deploy(vector.publicKeyHash);
        AccountCall memory call =
            AccountCall({to: address(token), value: 0, data: abi.encodeCall(TestToken.transfer, (RECEIVER, 400_000))});
        bytes memory mlDsaSignature = vector.mlDsaSignature;
        acceptOnStub(mlDsaSignature, account.executeDigest(call, 0));
        account.execute(call, 0, abi.encode(vector.publicKey, mlDsaSignature));

        assertEq(token.balanceOf(RECEIVER), 400_000);
        assertEq(token.balanceOf(expected), 0);
        assertEq(expected.balance, 3);
    }
}
