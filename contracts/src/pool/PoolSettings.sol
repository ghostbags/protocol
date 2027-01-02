// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

struct PoolSettings {
    bool shieldsPaused;
    uint32 asset;
    uint16 protocolFeeBps;
    uint64 minShield;
    uint64 maxShield;
    uint64 poolCap;
}

interface IPoolSettings {
    function poolSettings(address token) external view returns (PoolSettings memory);
}
