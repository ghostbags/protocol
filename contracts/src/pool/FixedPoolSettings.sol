// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {IPoolSettings, PoolSettings} from "./PoolSettings.sol";

contract FixedPoolSettings is IPoolSettings {
    uint16 public constant MAX_PROTOCOL_FEE_BPS = 100;

    bool public immutable shieldsPaused;
    uint16 public immutable protocolFeeBps;
    uint64 public immutable minShield;
    uint64 public immutable maxShield;
    uint64 public immutable poolCap;

    address[] private approvedTokens;
    mapping(address token => uint32 asset) public assetOf;

    error NoTokens();
    error InvalidToken(address token);
    error DuplicateToken(address token);
    error InvalidLimits(uint64 minShield, uint64 maxShield, uint64 poolCap);
    error ProtocolFeeTooHigh(uint16 protocolFeeBps, uint16 maxProtocolFeeBps);

    constructor(
        address[] memory tokens_,
        uint64 minShield_,
        uint64 maxShield_,
        uint64 poolCap_,
        uint16 protocolFeeBps_,
        bool shieldsPaused_
    ) {
        if (minShield_ == 0 || minShield_ > maxShield_ || maxShield_ > poolCap_) {
            revert InvalidLimits(minShield_, maxShield_, poolCap_);
        }
        if (protocolFeeBps_ > MAX_PROTOCOL_FEE_BPS) revert ProtocolFeeTooHigh(protocolFeeBps_, MAX_PROTOCOL_FEE_BPS);
        if (tokens_.length == 0) revert NoTokens();
        for (uint256 i = 0; i < tokens_.length; i++) {
            approve(tokens_[i], uint32(i + 1));
        }
        minShield = minShield_;
        maxShield = maxShield_;
        poolCap = poolCap_;
        protocolFeeBps = protocolFeeBps_;
        shieldsPaused = shieldsPaused_;
    }

    function poolSettings(address token) external view returns (PoolSettings memory) {
        return PoolSettings({
            shieldsPaused: shieldsPaused,
            asset: assetOf[token],
            protocolFeeBps: protocolFeeBps,
            minShield: minShield,
            maxShield: maxShield,
            poolCap: poolCap
        });
    }

    function tokens() external view returns (address[] memory) {
        return approvedTokens;
    }

    function approve(address token, uint32 asset) private {
        if (token.code.length == 0) revert InvalidToken(token);
        if (assetOf[token] != 0) revert DuplicateToken(token);
        assetOf[token] = asset;
        approvedTokens.push(token);
    }
}
