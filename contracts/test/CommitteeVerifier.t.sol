// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {CommitteeSignature, CommitteeVerifier} from "../src/CommitteeVerifier.sol";
import {ICommitteeKeys} from "../src/ICommitteeKeys.sol";
import {IProofVerifier} from "../src/IProofVerifier.sol";
import {ChangeableCommitteeKeys} from "./utils/ChangeableCommitteeKeys.sol";
import {ResultDigestVector, ResultDigestVectors} from "./utils/ResultDigestVectors.sol";
import {CommitteeSignatureVector, CommitteeSignatureVectors} from "./utils/CommitteeSignatureVectors.sol";

contract CommitteeVerifierTest is Test {
    CommitteeVerifier private verifier;
    ChangeableCommitteeKeys private keys;
    CommitteeSignatureVector[] private vectors;
    bytes32 private digest;

    function setUp() public {
        CommitteeSignatureVector[] memory read = CommitteeSignatureVectors.read();
        CommitteeSignatureVectors.installStub(read);
        for (uint256 i = 0; i < read.length; i++) {
            vectors.push(read[i]);
        }
        digest = read[0].message;
        keys = new ChangeableCommitteeKeys([read[0].keyHash, read[1].keyHash, read[2].keyHash]);
        verifier = new CommitteeVerifier(keys);
    }

    function test_TheVectorsAreOneSignatureOfEachNodeOverTheSameResultDigest() public view {
        assertEq(vectors.length, 3);
        ResultDigestVector[] memory results = ResultDigestVectors.read();
        for (uint256 i = 0; i < vectors.length; i++) {
            assertEq(vectors[i].node, i + 1);
            assertEq(vectors[i].keyHash, keccak256(vectors[i].publicKey), vectors[i].name);
            assertEq(vectors[i].message, digest);
            assertEq(vectors[i].result, results[0].name);
        }
        assertEq(digest, results[0].digest);
    }

    function test_StoresTheKeyHashOfEachNode() public view {
        assertEq(verifier.COMMITTEE_SIZE(), 3);
        assertEq(verifier.THRESHOLD(), 2);
        for (uint8 node = 1; node <= 3; node++) {
            assertEq(verifier.keyHash(node), vectors[node - 1].keyHash);
        }
    }

    function test_KeyHashRejectsANodeOutsideOneToThree() public {
        vm.expectRevert(abi.encodeWithSelector(CommitteeVerifier.UnknownNode.selector, 0));
        verifier.keyHash(0);
        vm.expectRevert(abi.encodeWithSelector(CommitteeVerifier.UnknownNode.selector, 4));
        verifier.keyHash(4);
    }

    function test_AcceptsTwoValidSignaturesOfAnyTwoNodes() public view {
        verifier.verify(digest, encode(signed(1), signed(2)));
        verifier.verify(digest, encode(signed(1), signed(3)));
        verifier.verify(digest, encode(signed(2), signed(3)));
    }

    function test_AcceptsThreeValidSignatures() public view {
        CommitteeSignature[] memory entries = new CommitteeSignature[](3);
        entries[0] = signed(1);
        entries[1] = signed(2);
        entries[2] = signed(3);
        verifier.verify(digest, abi.encode(entries));
    }

    function test_WorksThroughTheProofVerifierInterface() public view {
        IProofVerifier(address(verifier)).verify(digest, encode(signed(1), signed(3)));
    }

    function test_RejectsOneValidAndOneBadSignature() public {
        CommitteeSignature memory bad = signed(2);
        bad.signature = flipped(bad.signature, 0);
        expectRevertWith(CommitteeVerifier.InvalidSignature.selector, 2);
        verifier.verify(digest, encode(signed(1), bad));

        bad = signed(1);
        bad.signature = flipped(bad.signature, 3308);
        expectRevertWith(CommitteeVerifier.InvalidSignature.selector, 1);
        verifier.verify(digest, encode(bad, signed(3)));
    }

    function test_RejectsTwoSignaturesOfTheSameNode() public {
        expectRevertWith(CommitteeVerifier.NodesNotAscending.selector, 1);
        verifier.verify(digest, encode(signed(1), signed(1)));
    }

    function test_RejectsTwoSignaturesOfTheSameKeyUnderTwoNodes() public {
        CommitteeSignature memory copy = signed(1);
        copy.node = 2;
        expectRevertWith(CommitteeVerifier.WrongPublicKey.selector, 2);
        verifier.verify(digest, encode(signed(1), copy));
    }

    function test_RejectsNodesInDescendingOrder() public {
        expectRevertWith(CommitteeVerifier.NodesNotAscending.selector, 1);
        verifier.verify(digest, encode(signed(2), signed(1)));
    }

    function test_RejectsFewerThanTwoSignatures() public {
        CommitteeSignature[] memory one = new CommitteeSignature[](1);
        one[0] = signed(1);
        vm.expectRevert(abi.encodeWithSelector(CommitteeVerifier.NotEnoughSignatures.selector, 1, 2));
        verifier.verify(digest, abi.encode(one));

        vm.expectRevert(abi.encodeWithSelector(CommitteeVerifier.NotEnoughSignatures.selector, 0, 2));
        verifier.verify(digest, abi.encode(new CommitteeSignature[](0)));
    }

    function test_RejectsANodeOutsideOneToThree() public {
        CommitteeSignature memory stranger = signed(3);
        stranger.node = 4;
        expectRevertWith(CommitteeVerifier.UnknownNode.selector, 4);
        verifier.verify(digest, encode(signed(1), stranger));

        stranger.node = 0;
        expectRevertWith(CommitteeVerifier.UnknownNode.selector, 0);
        verifier.verify(digest, encode(stranger, signed(1)));
    }

    function test_RejectsAChangedByteInTheDigest() public {
        expectRevertWith(CommitteeVerifier.InvalidSignature.selector, 1);
        verifier.verify(digest ^ bytes32(uint256(1)), encode(signed(1), signed(2)));
    }

    function test_RejectsAChangedByteInAPublicKey() public {
        CommitteeSignature memory changed = signed(2);
        changed.publicKey = flipped(changed.publicKey, 1951);
        expectRevertWith(CommitteeVerifier.WrongPublicKey.selector, 2);
        verifier.verify(digest, encode(signed(1), changed));
    }

    function testFuzz_RejectsAChangedByteInASignature(uint256 index) public {
        CommitteeSignature memory changed = signed(3);
        changed.signature = flipped(changed.signature, bound(index, 0, changed.signature.length - 1));
        expectRevertWith(CommitteeVerifier.InvalidSignature.selector, 3);
        verifier.verify(digest, encode(signed(2), changed));
    }

    function testFuzz_RejectsAnyOtherDigest(bytes32 other) public {
        vm.assume(other != digest);
        expectRevertWith(CommitteeVerifier.InvalidSignature.selector, 2);
        verifier.verify(other, encode(signed(2), signed(3)));
    }

    function test_RejectsSignaturesThatAreNotAbiEncoded() public {
        vm.expectRevert();
        verifier.verify(digest, hex"0102");
    }

    function test_ConstructorRejectsAMissingKeySource() public {
        vm.expectRevert(CommitteeVerifier.ZeroAddress.selector);
        new CommitteeVerifier(ICommitteeKeys(address(0)));
    }

    function test_ChecksTheCurrentKeysOfItsKeySource() public {
        assertEq(address(verifier.committeeKeys()), address(keys));
        keys.change([vectors[1].keyHash, vectors[0].keyHash, vectors[2].keyHash]);

        assertEq(verifier.keyHash(1), vectors[1].keyHash);
        expectRevertWith(CommitteeVerifier.WrongPublicKey.selector, 1);
        verifier.verify(digest, encode(signed(1), signed(3)));

        keys.change([vectors[0].keyHash, vectors[1].keyHash, vectors[2].keyHash]);
        verifier.verify(digest, encode(signed(1), signed(3)));
    }

    function signed(uint8 node) private view returns (CommitteeSignature memory) {
        CommitteeSignatureVector storage vector = vectors[node - 1];
        return CommitteeSignature({node: node, publicKey: vector.publicKey, signature: vector.signature});
    }

    function encode(CommitteeSignature memory first, CommitteeSignature memory second)
        private
        pure
        returns (bytes memory)
    {
        CommitteeSignature[] memory entries = new CommitteeSignature[](2);
        entries[0] = first;
        entries[1] = second;
        return abi.encode(entries);
    }

    function expectRevertWith(bytes4 selector, uint8 node) private {
        vm.expectRevert(abi.encodeWithSelector(selector, node));
    }

    function flipped(bytes memory data, uint256 index) private pure returns (bytes memory copy) {
        copy = bytes.concat(data);
        copy[index] = copy[index] ^ 0x01;
    }
}
