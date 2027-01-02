// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {ICommitteeKeys} from "../../src/ICommitteeKeys.sol";

contract ChangeableCommitteeKeys is ICommitteeKeys {
    bytes32[3] private keyHashes;

    constructor(bytes32[3] memory initial) {
        keyHashes = initial;
    }

    function change(bytes32[3] memory next) external {
        keyHashes = next;
    }

    function committeeKeyHashes() external view returns (bytes32[3] memory) {
        return keyHashes;
    }
}
