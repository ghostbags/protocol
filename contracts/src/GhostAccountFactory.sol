// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {GhostAccount} from "./GhostAccount.sol";

contract GhostAccountFactory {
    event AccountDeployed(address indexed account, bytes32 indexed publicKeyHash);

    error AccountAlreadyDeployed(address account);

    function accountInitCodeHash(bytes32 publicKeyHash) public pure returns (bytes32) {
        return keccak256(bytes.concat(type(GhostAccount).creationCode, abi.encode(publicKeyHash)));
    }

    function accountAddress(bytes32 publicKeyHash) public view returns (address) {
        bytes32 create2Hash =
            keccak256(abi.encodePacked(bytes1(0xff), address(this), publicKeyHash, accountInitCodeHash(publicKeyHash)));
        return address(uint160(uint256(create2Hash)));
    }

    function deploy(bytes32 publicKeyHash) external returns (GhostAccount account) {
        address expected = accountAddress(publicKeyHash);
        if (expected.code.length != 0) revert AccountAlreadyDeployed(expected);
        account = new GhostAccount{salt: publicKeyHash}(publicKeyHash);
        emit AccountDeployed(address(account), publicKeyHash);
    }
}
