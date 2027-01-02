// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {INoteTree} from "../src/INoteTree.sol";
import {NoteTreeEmitter} from "./utils/NoteTreeEmitter.sol";

contract NoteTreeTest is Test {
    bytes32 private constant NOTES_COMMITTED_TOPIC = 0x2211a4d44df55cbe2b153f8ecefaa27bb8ea7f0ca827c8a7faecb044036b1589;

    function test_NotesCommittedHasTheDocumentedTopic() public pure {
        assertEq(INoteTree.NotesCommitted.selector, NOTES_COMMITTED_TOPIC);
    }

    function test_TheEmitterCommitsLeavesInOrderFromLeafZero() public {
        NoteTreeEmitter emitter = new NoteTreeEmitter(hex"01");
        bytes[] memory two = new bytes[](2);
        two[0] = hex"aa";
        two[1] = hex"bb";
        bytes[] memory one = new bytes[](1);
        one[0] = hex"cc";

        vm.expectEmit(true, false, false, true, address(emitter));
        emit INoteTree.NotesCommitted(0, two, two, hex"02");
        emitter.commitNotes(two, two, hex"02");
        vm.expectEmit(true, false, false, true, address(emitter));
        emit INoteTree.NotesCommitted(2, one, one, hex"03");
        emitter.commitNotes(one, one, hex"03");

        assertEq(emitter.noteCount(), 3);
        assertEq(emitter.currentRoot(), hex"03");
    }
}
