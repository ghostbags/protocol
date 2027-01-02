// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {MlDsa65} from "./lib/MlDsa65.sol";
import {ResultDigest} from "./lib/ResultDigest.sol";

contract GhostPass {
    struct App {
        string name;
        address feeRecipient;
        uint16 feeBps;
        uint64 nonce;
        bytes32 publicKeyHash;
    }

    struct PendingFeeIncrease {
        uint16 feeBps;
        uint64 effectiveAt;
    }

    string public constant name = "GhostPass";
    string public constant symbol = "GPASS";
    uint16 public constant MAX_FEE_BPS = 30;
    uint64 public constant REGISTRATION_NONCE = 0;
    bytes24 public constant REGISTRATION_TAG = "GhostBags.v1.registerApp";
    bytes22 public constant CHANGE_TAG = "GhostBags.v1.changeApp";
    uint64 public constant FEE_INCREASE_DELAY = 24 hours;

    bytes4 private constant ERC165_INTERFACE = 0x01ffc9a7;
    bytes4 private constant ERC721_INTERFACE = 0x80ac58cd;
    bytes4 private constant ERC5192_INTERFACE = 0xb45a3c0e;

    uint256 public appCount;
    mapping(bytes32 publicKeyHash => uint256 appId) public appIdOfPublicKeyHash;
    mapping(uint256 appId => App) private apps;
    mapping(uint256 appId => PendingFeeIncrease) private pendingFeeIncreases;
    mapping(uint256 appId => address holder) private holders;
    mapping(address holder => uint256 count) private balances;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);
    event Locked(uint256 tokenId);
    event Unlocked(uint256 tokenId);
    event AppRegistered(
        uint256 indexed appId,
        address indexed holder,
        address feeRecipient,
        uint16 feeBps,
        bytes32 publicKeyHash,
        string name
    );
    event AppChanged(uint256 indexed appId, uint64 nonce, address feeRecipient, uint16 feeBps, uint64 feeEffectiveAt);

    error FeeTooHigh(uint16 feeBps, uint16 maxFeeBps);
    error ZeroFeeRecipient();
    error PublicKeyAlreadyRegistered(uint256 appId);
    error InvalidSignature();
    error Soulbound();
    error UnknownApp(uint256 appId);
    error ZeroAddress();
    error WrongNonce(uint256 appId, uint64 nonce, uint64 expectedNonce);
    error WrongAppKey(uint256 appId);

    function registerApp(
        string calldata appName,
        address feeRecipient,
        uint16 feeBps,
        bytes calldata publicKey,
        bytes calldata signature
    ) external returns (uint256 appId) {
        if (feeBps > MAX_FEE_BPS) revert FeeTooHigh(feeBps, MAX_FEE_BPS);
        if (feeRecipient == address(0)) revert ZeroFeeRecipient();
        bytes32 publicKeyHash = keccak256(publicKey);
        uint256 existing = appIdOfPublicKeyHash[publicKeyHash];
        if (existing != 0) revert PublicKeyAlreadyRegistered(existing);
        bytes32 digest = registrationDigest(msg.sender, appName, feeRecipient, feeBps);
        if (!MlDsa65.verify(publicKey, signature, abi.encodePacked(digest))) revert InvalidSignature();
        appId = mint(App(appName, feeRecipient, feeBps, REGISTRATION_NONCE + 1, publicKeyHash));
    }

    function registrationDigest(address holder, string memory appName, address feeRecipient, uint16 feeBps)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encodePacked(
                REGISTRATION_TAG,
                ResultDigest.domain(block.chainid, address(this)),
                holder,
                keccak256(bytes(appName)),
                feeRecipient,
                feeBps,
                uint256(REGISTRATION_NONCE)
            )
        );
    }

    function changeApp(
        uint256 appId,
        uint64 nonce,
        address feeRecipient,
        uint16 feeBps,
        bytes calldata publicKey,
        bytes calldata signature
    ) external {
        requireApp(appId);
        App storage stored = apps[appId];
        if (nonce != stored.nonce) revert WrongNonce(appId, nonce, stored.nonce);
        if (feeBps > MAX_FEE_BPS) revert FeeTooHigh(feeBps, MAX_FEE_BPS);
        if (feeRecipient == address(0)) revert ZeroFeeRecipient();
        if (keccak256(publicKey) != stored.publicKeyHash) revert WrongAppKey(appId);
        bytes32 digest = changeDigest(appId, feeRecipient, feeBps, nonce);
        if (!MlDsa65.verify(publicKey, signature, abi.encodePacked(digest))) revert InvalidSignature();

        settlePendingFeeIncrease(appId);
        stored.nonce = nonce + 1;
        stored.feeRecipient = feeRecipient;
        uint64 feeEffectiveAt = scheduleFee(appId, stored, feeBps);
        emit AppChanged(appId, nonce, feeRecipient, feeBps, feeEffectiveAt);
    }

    function changeDigest(uint256 appId, address feeRecipient, uint16 feeBps, uint64 nonce)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encodePacked(
                CHANGE_TAG,
                ResultDigest.domain(block.chainid, address(this)),
                appId,
                feeRecipient,
                feeBps,
                uint256(nonce)
            )
        );
    }

    function app(uint256 appId) external view returns (App memory current) {
        requireApp(appId);
        current = apps[appId];
        PendingFeeIncrease memory pending = pendingFeeIncreases[appId];
        if (isDue(pending)) current.feeBps = pending.feeBps;
    }

    function pendingFeeIncrease(uint256 appId) external view returns (PendingFeeIncrease memory pending) {
        requireApp(appId);
        pending = pendingFeeIncreases[appId];
        if (isDue(pending)) delete pending;
    }

    function ownerOf(uint256 tokenId) external view returns (address) {
        return requireApp(tokenId);
    }

    function balanceOf(address holder) external view returns (uint256) {
        if (holder == address(0)) revert ZeroAddress();
        return balances[holder];
    }

    function locked(uint256 tokenId) external view returns (bool) {
        requireApp(tokenId);
        return true;
    }

    function getApproved(uint256 tokenId) external view returns (address) {
        requireApp(tokenId);
        return address(0);
    }

    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    function approve(address, uint256) external pure {
        revert Soulbound();
    }

    function setApprovalForAll(address, bool) external pure {
        revert Soulbound();
    }

    function transferFrom(address, address, uint256) external pure {
        revert Soulbound();
    }

    function safeTransferFrom(address, address, uint256) external pure {
        revert Soulbound();
    }

    function safeTransferFrom(address, address, uint256, bytes calldata) external pure {
        revert Soulbound();
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == ERC165_INTERFACE || interfaceId == ERC721_INTERFACE || interfaceId == ERC5192_INTERFACE;
    }

    function mint(App memory registered) private returns (uint256 appId) {
        appId = ++appCount;
        appIdOfPublicKeyHash[registered.publicKeyHash] = appId;
        apps[appId] = registered;
        holders[appId] = msg.sender;
        balances[msg.sender] += 1;

        emit Transfer(address(0), msg.sender, appId);
        emit Locked(appId);
        emit AppRegistered(
            appId, msg.sender, registered.feeRecipient, registered.feeBps, registered.publicKeyHash, registered.name
        );
    }

    function scheduleFee(uint256 appId, App storage stored, uint16 feeBps) private returns (uint64 feeEffectiveAt) {
        PendingFeeIncrease storage pending = pendingFeeIncreases[appId];
        if (feeBps <= stored.feeBps) {
            stored.feeBps = feeBps;
            delete pendingFeeIncreases[appId];
            return uint64(block.timestamp);
        }
        if (pending.feeBps != feeBps) {
            pending.feeBps = feeBps;
            pending.effectiveAt = uint64(block.timestamp) + FEE_INCREASE_DELAY;
        }
        return pending.effectiveAt;
    }

    function settlePendingFeeIncrease(uint256 appId) private {
        PendingFeeIncrease memory pending = pendingFeeIncreases[appId];
        if (!isDue(pending)) return;
        apps[appId].feeBps = pending.feeBps;
        delete pendingFeeIncreases[appId];
    }

    function isDue(PendingFeeIncrease memory pending) private view returns (bool) {
        return pending.effectiveAt != 0 && block.timestamp >= pending.effectiveAt;
    }

    function requireApp(uint256 appId) private view returns (address holder) {
        holder = holders[appId];
        if (holder == address(0)) revert UnknownApp(appId);
    }
}
