// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {ResultDigest, ResultKind} from "../src/lib/ResultDigest.sol";
import {ResultDigestVector, ResultDigestVectors} from "./utils/ResultDigestVectors.sol";

contract ResultDigestCaller {
    function digest(ResultDigestVector memory v) external pure returns (bytes32) {
        return ResultDigest.digest(v.chainId, v.pool, v.kind, v.proofHash, v.publicData, v.oldRoot, v.newRoot, v.nonce);
    }
}

contract ResultDigestTest is Test {
    ResultDigestCaller private caller;

    function setUp() public {
        caller = new ResultDigestCaller();
    }

    function test_MatchesEveryVectorDomain() public view {
        ResultDigestVector[] memory vectors = ResultDigestVectors.read();
        assertEq(vectors.length, 5);
        for (uint256 i = 0; i < vectors.length; i++) {
            assertEq(ResultDigest.domain(vectors[i].chainId, vectors[i].pool), vectors[i].domain, vectors[i].name);
        }
    }

    function test_MatchesEveryVectorDigest() public view {
        ResultDigestVector[] memory vectors = ResultDigestVectors.read();
        for (uint256 i = 0; i < vectors.length; i++) {
            assertEq(caller.digest(vectors[i]), vectors[i].digest, vectors[i].name);
        }
    }

    function test_DigestIsTheHashOfTheVectorEncoding() public view {
        ResultDigestVector[] memory vectors = ResultDigestVectors.read();
        for (uint256 i = 0; i < vectors.length; i++) {
            assertEq(keccak256(vectors[i].encoded), vectors[i].digest, vectors[i].name);
            assertEq(keccak256(vectors[i].publicData), vectors[i].publicDataHash, vectors[i].name);
        }
    }

    function test_VectorsHaveBothKinds() public view {
        ResultDigestVector[] memory vectors = ResultDigestVectors.read();
        bool transact;
        bool commitShields;
        for (uint256 i = 0; i < vectors.length; i++) {
            transact = transact || vectors[i].kind == ResultKind.Transact;
            commitShields = commitShields || vectors[i].kind == ResultKind.CommitShields;
        }
        assertTrue(transact && commitShields);
    }

    function testFuzz_ChainIdChangesTheDigest(uint256 chainId) public view {
        ResultDigestVector memory v = firstVector();
        vm.assume(chainId != v.chainId);
        bytes32 before = caller.digest(v);
        v.chainId = chainId;
        assertNotEq(caller.digest(v), before);
        assertNotEq(ResultDigest.domain(chainId, v.pool), v.domain);
    }

    function testFuzz_PoolChangesTheDigest(address pool) public view {
        ResultDigestVector memory v = firstVector();
        vm.assume(pool != v.pool);
        bytes32 before = caller.digest(v);
        v.pool = pool;
        assertNotEq(caller.digest(v), before);
        assertNotEq(ResultDigest.domain(v.chainId, pool), v.domain);
    }

    function test_KindChangesTheDigest() public view {
        ResultDigestVector memory v = firstVector();
        bytes32 before = caller.digest(v);
        v.kind = v.kind == ResultKind.Transact ? ResultKind.CommitShields : ResultKind.Transact;
        assertNotEq(caller.digest(v), before);
    }

    function testFuzz_ProofHashChangesTheDigest(bytes32 proofHash) public view {
        ResultDigestVector memory v = firstVector();
        vm.assume(proofHash != v.proofHash);
        bytes32 before = caller.digest(v);
        v.proofHash = proofHash;
        assertNotEq(caller.digest(v), before);
    }

    function testFuzz_PublicDataChangesTheDigest(bytes memory publicData) public view {
        ResultDigestVector memory v = firstVector();
        vm.assume(keccak256(publicData) != keccak256(v.publicData));
        bytes32 before = caller.digest(v);
        v.publicData = publicData;
        assertNotEq(caller.digest(v), before);
    }

    function testFuzz_OldRootChangesTheDigest(bytes32 high, bytes16 low) public view {
        ResultDigestVector memory v = firstVector();
        bytes memory root = abi.encodePacked(high, low);
        vm.assume(keccak256(root) != keccak256(v.oldRoot));
        bytes32 before = caller.digest(v);
        v.oldRoot = root;
        assertNotEq(caller.digest(v), before);
    }

    function testFuzz_NewRootChangesTheDigest(bytes32 high, bytes16 low) public view {
        ResultDigestVector memory v = firstVector();
        bytes memory root = abi.encodePacked(high, low);
        vm.assume(keccak256(root) != keccak256(v.newRoot));
        bytes32 before = caller.digest(v);
        v.newRoot = root;
        assertNotEq(caller.digest(v), before);
    }

    function test_SwappedRootsChangeTheDigest() public view {
        ResultDigestVector memory v = firstVector();
        bytes32 before = caller.digest(v);
        (v.oldRoot, v.newRoot) = (v.newRoot, v.oldRoot);
        assertNotEq(caller.digest(v), before);
    }

    function testFuzz_NonceChangesTheDigest(uint256 nonce) public view {
        ResultDigestVector memory v = firstVector();
        vm.assume(nonce != v.nonce);
        bytes32 before = caller.digest(v);
        v.nonce = nonce;
        assertNotEq(caller.digest(v), before);
    }

    function test_RevertsWhenOldRootIsNot48Bytes() public {
        ResultDigestVector memory v = firstVector();
        v.oldRoot = new bytes(32);
        vm.expectRevert(abi.encodeWithSelector(ResultDigest.InvalidRootLength.selector, 32));
        caller.digest(v);
    }

    function test_RevertsWhenNewRootIsNot48Bytes() public {
        ResultDigestVector memory v = firstVector();
        v.newRoot = new bytes(49);
        vm.expectRevert(abi.encodeWithSelector(ResultDigest.InvalidRootLength.selector, 49));
        caller.digest(v);
    }

    function firstVector() private view returns (ResultDigestVector memory) {
        return ResultDigestVectors.read()[0];
    }
}
