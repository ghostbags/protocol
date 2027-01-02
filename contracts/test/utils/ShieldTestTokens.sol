// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

contract ShieldTestToken {
    enum Behavior {
        Standard,
        ReturnsFalse,
        ReturnsNothing,
        TakesAFee
    }

    uint8 public immutable decimals;
    Behavior public immutable behavior;
    mapping(address account => uint256 amount) public balanceOf;
    mapping(address account => mapping(address spender => uint256 amount)) public allowance;

    constructor(uint8 decimals_, Behavior behavior_) {
        decimals = decimals_;
        behavior = behavior_;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        if (behavior == Behavior.ReturnsNothing) {
            assembly {
                return(0, 0)
            }
        }
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        if (behavior == Behavior.ReturnsFalse) return false;
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += behavior == Behavior.TakesAFee ? amount - 1 : amount;
        if (behavior == Behavior.ReturnsNothing) {
            assembly {
                return(0, 0)
            }
        }
        return true;
    }
}
