// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {ICommitteeKeys} from "./ICommitteeKeys.sol";
import {IScreenerKey} from "./IScreenerKey.sol";
import {IERC20} from "./lib/IERC20.sol";
import {ResultDigest} from "./lib/ResultDigest.sol";
import {SlhDsa} from "./lib/SlhDsa.sol";
import {IPoolSettings, PoolSettings, ScreeningSettings} from "./pool/PoolSettings.sol";

enum AdminAction {
    Pause,
    Unpause,
    Cancel,
    SetLimits,
    SetProtocolFee,
    SetToken,
    SetCommitteeKeys,
    SetScreenerKey
}

struct ScheduledAction {
    bool pending;
    uint64 readyAt;
}

struct AdminSettings {
    address[] tokens;
    uint64 minShield;
    uint64 maxShield;
    uint64 poolCap;
    uint16 protocolFeeBps;
    bytes32[3] committeeKeyHashes;
    bytes32 screenerKeyHash;
    uint32 refundDelay;
    address protocolFeeRecipient;
}

contract GhostAdmin is IPoolSettings, ICommitteeKeys, IScreenerKey {
    bytes18 public constant ACTION_TAG = "GhostBags.v1.admin";
    uint256 public constant TIMELOCK = 48 hours;
    uint16 public constant MAX_PROTOCOL_FEE_BPS = 100;
    uint8 public constant COMMITTEE_SIZE = 3;
    uint32 public constant MAX_REFUND_DELAY = 24 hours;
    uint64 public constant MAX_SHIELD_CEILING = 10_000e6;
    uint64 public constant POOL_CAP_CEILING = 1_000_000e6;
    uint8 public constant TOKEN_DECIMALS = 6;

    bytes32 public immutable adminPublicKey;
    uint32 public immutable refundDelay;
    address public immutable protocolFeeRecipient;

    bool public shieldsPaused;
    uint16 public protocolFeeBps;
    uint64 public minShield;
    uint64 public maxShield;
    uint64 public poolCap;
    bytes32 public screenerKeyHash;
    bytes32[3] private currentCommitteeKeyHashes;

    address[] private listedTokens;
    mapping(address token => uint32 asset) public assetOf;
    mapping(address token => bool) public isApproved;

    mapping(uint256 nonce => bool) public nonceUsed;
    mapping(bytes32 actionId => ScheduledAction) private scheduled;

    event PauseChanged(bool paused, uint256 nonce);
    event ActionScheduled(bytes32 indexed actionId, AdminAction action, bytes data, uint256 nonce, uint256 readyAt);
    event ActionCancelled(bytes32 indexed actionId, uint256 nonce);
    event ActionExecuted(bytes32 indexed actionId, AdminAction action, bytes data);

    error InvalidAdminPublicKey();
    error InvalidSignature();
    error NonceAlreadyUsed(uint256 nonce);
    error NotTimelocked(AdminAction action);
    error ActionNotScheduled(bytes32 actionId);
    error ActionNotReady(bytes32 actionId, uint256 readyAt);
    error NoTokens();
    error InvalidToken(address token);
    error InvalidTokenDecimals(address token);
    error DuplicateToken(address token);
    error InvalidLimits(uint64 minShield, uint64 maxShield, uint64 poolCap);
    error ProtocolFeeTooHigh(uint16 protocolFeeBps, uint16 maxProtocolFeeBps);
    error InvalidKeyHash(uint8 node);
    error DuplicateKeyHash(uint8 node);
    error InvalidScreenerKeyHash();
    error InvalidRefundDelay(uint32 refundDelay, uint32 maxRefundDelay);
    error InvalidProtocolFeeRecipient();
    error UnknownNode(uint8 node);

    constructor(bytes32 adminPublicKey_, AdminSettings memory initial) {
        if (adminPublicKey_ == bytes32(0)) revert InvalidAdminPublicKey();
        if (initial.tokens.length == 0) revert NoTokens();
        if (initial.refundDelay == 0 || initial.refundDelay > MAX_REFUND_DELAY) {
            revert InvalidRefundDelay(initial.refundDelay, MAX_REFUND_DELAY);
        }
        if (initial.protocolFeeRecipient == address(0)) revert InvalidProtocolFeeRecipient();
        adminPublicKey = adminPublicKey_;
        refundDelay = initial.refundDelay;
        protocolFeeRecipient = initial.protocolFeeRecipient;
        for (uint256 i = 0; i < initial.tokens.length; i++) {
            address token = initial.tokens[i];
            requireToken(token);
            if (assetOf[token] != 0) revert DuplicateToken(token);
            approveToken(token);
        }
        applyLimits(initial.minShield, initial.maxShield, initial.poolCap);
        applyProtocolFee(initial.protocolFeeBps);
        applyCommitteeKeys(initial.committeeKeyHashes);
        applyScreenerKey(initial.screenerKeyHash);
    }

    function pause(uint256 nonce, bytes calldata signature) external {
        authorize(AdminAction.Pause, "", nonce, signature);
        shieldsPaused = true;
        emit PauseChanged(true, nonce);
    }

    function unpause(uint256 nonce, bytes calldata signature) external {
        authorize(AdminAction.Unpause, "", nonce, signature);
        shieldsPaused = false;
        emit PauseChanged(false, nonce);
    }

    function schedule(AdminAction action, bytes calldata data, uint256 nonce, bytes calldata signature)
        external
        returns (bytes32 actionId)
    {
        requireTimelocked(action);
        checkAction(action, data);
        actionId = authorize(action, data, nonce, signature);
        uint256 time = block.timestamp + TIMELOCK;
        scheduled[actionId] = ScheduledAction({pending: true, readyAt: uint64(time)});
        emit ActionScheduled(actionId, action, data, nonce, time);
    }

    function cancel(bytes32 actionId, uint256 nonce, bytes calldata signature) external {
        if (!scheduled[actionId].pending) revert ActionNotScheduled(actionId);
        authorize(AdminAction.Cancel, abi.encode(actionId), nonce, signature);
        delete scheduled[actionId];
        emit ActionCancelled(actionId, nonce);
    }

    function execute(AdminAction action, bytes calldata data, uint256 nonce) external {
        bytes32 actionId = actionDigest(action, data, nonce);
        ScheduledAction memory entry = scheduled[actionId];
        if (!entry.pending) revert ActionNotScheduled(actionId);
        if (block.timestamp < entry.readyAt) revert ActionNotReady(actionId, entry.readyAt);
        delete scheduled[actionId];
        applyAction(action, data);
        emit ActionExecuted(actionId, action, data);
    }

    function actionDigest(AdminAction action, bytes memory data, uint256 nonce) public view returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                ACTION_TAG, ResultDigest.domain(block.chainid, address(this)), action, keccak256(data), nonce
            )
        );
    }

    function readyAt(bytes32 actionId) external view returns (uint256) {
        return scheduled[actionId].readyAt;
    }

    function poolSettings(address token) external view returns (PoolSettings memory) {
        return PoolSettings({
            shieldsPaused: shieldsPaused,
            asset: isApproved[token] ? assetOf[token] : 0,
            protocolFeeBps: protocolFeeBps,
            minShield: minShield,
            maxShield: maxShield,
            poolCap: poolCap
        });
    }

    function screeningSettings() external view returns (ScreeningSettings memory) {
        return ScreeningSettings({
            screenerKeyHash: screenerKeyHash, refundDelay: refundDelay, protocolFeeRecipient: protocolFeeRecipient
        });
    }

    function committeeKeyHash(uint8 node) external view returns (bytes32) {
        if (node == 0 || node > COMMITTEE_SIZE) revert UnknownNode(node);
        return currentCommitteeKeyHashes[node - 1];
    }

    function committeeKeyHashes() external view returns (bytes32[3] memory) {
        return currentCommitteeKeyHashes;
    }

    function tokens() external view returns (address[] memory) {
        return listedTokens;
    }

    function authorize(AdminAction action, bytes memory data, uint256 nonce, bytes calldata signature)
        private
        returns (bytes32 digest)
    {
        if (nonceUsed[nonce]) revert NonceAlreadyUsed(nonce);
        digest = actionDigest(action, data, nonce);
        if (!SlhDsa.verify(adminPublicKey, digest, signature)) revert InvalidSignature();
        nonceUsed[nonce] = true;
    }

    function requireTimelocked(AdminAction action) private pure {
        if (action == AdminAction.Pause || action == AdminAction.Unpause || action == AdminAction.Cancel) {
            revert NotTimelocked(action);
        }
    }

    function checkAction(AdminAction action, bytes calldata data) private view {
        if (action == AdminAction.SetLimits) {
            (uint64 min, uint64 max, uint64 cap) = abi.decode(data, (uint64, uint64, uint64));
            checkLimits(min, max, cap);
        } else if (action == AdminAction.SetProtocolFee) {
            checkProtocolFee(abi.decode(data, (uint16)));
        } else if (action == AdminAction.SetToken) {
            (address token, bool approved) = abi.decode(data, (address, bool));
            if (approved) requireToken(token);
            else if (assetOf[token] == 0) revert InvalidToken(token);
        } else if (action == AdminAction.SetCommitteeKeys) {
            checkCommitteeKeys(abi.decode(data, (bytes32[3])));
        } else if (action == AdminAction.SetScreenerKey) {
            checkScreenerKey(abi.decode(data, (bytes32)));
        } else {
            revert NotTimelocked(action);
        }
    }

    function applyAction(AdminAction action, bytes calldata data) private {
        if (action == AdminAction.SetLimits) {
            (uint64 min, uint64 max, uint64 cap) = abi.decode(data, (uint64, uint64, uint64));
            applyLimits(min, max, cap);
        } else if (action == AdminAction.SetProtocolFee) {
            applyProtocolFee(abi.decode(data, (uint16)));
        } else if (action == AdminAction.SetToken) {
            (address token, bool approved) = abi.decode(data, (address, bool));
            if (approved) approveListedToken(token);
            else isApproved[token] = false;
        } else if (action == AdminAction.SetCommitteeKeys) {
            applyCommitteeKeys(abi.decode(data, (bytes32[3])));
        } else if (action == AdminAction.SetScreenerKey) {
            applyScreenerKey(abi.decode(data, (bytes32)));
        } else {
            revert NotTimelocked(action);
        }
    }

    function approveToken(address token) private {
        if (assetOf[token] == 0) {
            listedTokens.push(token);
            assetOf[token] = uint32(listedTokens.length);
        }
        isApproved[token] = true;
    }

    function approveListedToken(address token) private {
        requireTokenDecimals(token);
        approveToken(token);
    }

    function applyLimits(uint64 min, uint64 max, uint64 cap) private {
        checkLimits(min, max, cap);
        minShield = min;
        maxShield = max;
        poolCap = cap;
    }

    function applyProtocolFee(uint16 feeBps) private {
        checkProtocolFee(feeBps);
        protocolFeeBps = feeBps;
    }

    function applyCommitteeKeys(bytes32[3] memory keyHashes) private {
        checkCommitteeKeys(keyHashes);
        currentCommitteeKeyHashes = keyHashes;
    }

    function applyScreenerKey(bytes32 keyHash) private {
        checkScreenerKey(keyHash);
        screenerKeyHash = keyHash;
    }

    function requireToken(address token) private view {
        if (token.code.length == 0) revert InvalidToken(token);
    }

    function requireTokenDecimals(address token) private view {
        (bool success, bytes memory output) = token.staticcall(abi.encodeCall(IERC20.decimals, ()));
        if (!success || output.length != 32 || abi.decode(output, (uint256)) != TOKEN_DECIMALS) {
            revert InvalidTokenDecimals(token);
        }
    }

    function checkLimits(uint64 min, uint64 max, uint64 cap) private pure {
        bool capsOn = min != 0 && min <= max && max <= cap;
        bool underCeilings = max <= MAX_SHIELD_CEILING && cap <= POOL_CAP_CEILING;
        if (!capsOn || !underCeilings) revert InvalidLimits(min, max, cap);
    }

    function checkProtocolFee(uint16 feeBps) private pure {
        if (feeBps > MAX_PROTOCOL_FEE_BPS) revert ProtocolFeeTooHigh(feeBps, MAX_PROTOCOL_FEE_BPS);
    }

    function checkCommitteeKeys(bytes32[3] memory keyHashes) private pure {
        for (uint8 node = 1; node <= COMMITTEE_SIZE; node++) {
            bytes32 candidate = keyHashes[node - 1];
            if (candidate == bytes32(0)) revert InvalidKeyHash(node);
            for (uint8 earlier = 1; earlier < node; earlier++) {
                if (keyHashes[earlier - 1] == candidate) revert DuplicateKeyHash(node);
            }
        }
    }

    function checkScreenerKey(bytes32 keyHash) private pure {
        if (keyHash == bytes32(0)) revert InvalidScreenerKeyHash();
    }
}
