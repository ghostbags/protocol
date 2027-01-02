// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {AdminAction, AdminSettings, GhostAdmin} from "../../src/GhostAdmin.sol";
import {AdminActionVector, AdminActionVectors} from "../utils/AdminActionVectors.sol";
import {ShieldTestToken} from "../utils/ShieldTestTokens.sol";

abstract contract GhostAdminTestBase is Test {
    address internal constant ADMIN = 0x5EED0000000000000000000000000000000000ad;
    address internal constant TOKEN_1 = 0x5eeD0000000000000000000000000000000070c1;
    address internal constant TOKEN_2 = 0x5eeD0000000000000000000000000000000070c2;
    uint64 internal constant MIN_SHIELD = 100_000;
    uint64 internal constant MAX_SHIELD = 100_000_000;
    uint64 internal constant POOL_CAP = 5_000_000_000;
    uint16 internal constant PROTOCOL_FEE_BPS = 10;
    uint256 internal constant TIMELOCK = 48 hours;
    uint32 internal constant REFUND_DELAY = 24 hours;
    address internal constant PROTOCOL_FEE_RECIPIENT = 0x5EEd00000000000000000000000000000000FEE1;

    uint256 internal constant PAUSE = 0;
    uint256 internal constant UNPAUSE = 1;
    uint256 internal constant SET_LIMITS = 2;
    uint256 internal constant SET_PROTOCOL_FEE = 3;
    uint256 internal constant APPROVE_TOKEN_2 = 4;
    uint256 internal constant REMOVE_TOKEN_1 = 5;
    uint256 internal constant SET_COMMITTEE_KEYS = 6;
    uint256 internal constant SET_SCREENER_KEY = 7;
    uint256 internal constant CANCEL_LIMITS = 8;

    GhostAdmin internal admin;
    AdminActionVector[] internal vectors;

    function setUp() public virtual {
        AdminActionVector[] memory read = AdminActionVectors.read();
        AdminActionVectors.installStub(read);
        for (uint256 i = 0; i < read.length; i++) {
            vectors.push(read[i]);
        }
        deployToken(TOKEN_1);
        deployToken(TOKEN_2);
        deployCodeTo("GhostAdmin.sol:GhostAdmin", abi.encode(read[0].publicKey, initialSettings()), ADMIN);
        admin = GhostAdmin(ADMIN);
    }

    function initialSettings() internal pure returns (AdminSettings memory settings) {
        settings.tokens = new address[](1);
        settings.tokens[0] = TOKEN_1;
        settings.minShield = MIN_SHIELD;
        settings.maxShield = MAX_SHIELD;
        settings.poolCap = POOL_CAP;
        settings.protocolFeeBps = PROTOCOL_FEE_BPS;
        settings.committeeKeyHashes = [keccak256("node 1"), keccak256("node 2"), keccak256("node 3")];
        settings.screenerKeyHash = keccak256("screener");
        settings.refundDelay = REFUND_DELAY;
        settings.protocolFeeRecipient = PROTOCOL_FEE_RECIPIENT;
    }

    function deployToken(address location) internal {
        deployCodeTo(
            "ShieldTestTokens.sol:ShieldTestToken", abi.encode(uint8(6), ShieldTestToken.Behavior.Standard), location
        );
    }

    function signed(uint256 index) internal view returns (AdminActionVector memory) {
        return vectors[index];
    }

    function actionOf(AdminActionVector memory vector) internal pure returns (AdminAction) {
        return AdminAction(vector.code);
    }

    function scheduleVector(uint256 index) internal returns (bytes32 actionId) {
        AdminActionVector memory vector = vectors[index];
        actionId = admin.schedule(actionOf(vector), vector.data, vector.nonce, vector.signature);
    }

    function executeVector(uint256 index) internal {
        AdminActionVector memory vector = vectors[index];
        admin.execute(actionOf(vector), vector.data, vector.nonce);
    }

    function scheduleAndExecute(uint256 index) internal {
        scheduleVector(index);
        vm.warp(block.timestamp + TIMELOCK);
        executeVector(index);
    }

    function flipped(bytes memory input, uint256 index) internal pure returns (bytes memory changed) {
        changed = bytes.concat(input);
        changed[index] = changed[index] ^ 0x01;
    }
}
