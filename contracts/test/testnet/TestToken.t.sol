// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {TestToken} from "../../src/testnet/TestToken.sol";

contract TestTokenTest is Test {
    event Transfer(address indexed from, address indexed to, uint256 amount);
    event Approval(address indexed owner, address indexed spender, uint256 amount);

    TestToken private token;
    address private holder = makeAddr("holder");
    address private spender = makeAddr("spender");

    function setUp() public {
        token = new TestToken();
    }

    function test_IsASixDecimalTestToken() public view {
        assertEq(token.decimals(), 6);
        assertEq(token.name(), "Ghost Bags Test USD");
        assertEq(token.symbol(), "gbUSD");
        assertEq(token.minter(), address(this));
    }

    function test_TheMinterMints() public {
        vm.expectEmit(address(token));
        emit Transfer(address(0), holder, 5_000_000);
        token.mint(holder, 5_000_000);

        assertEq(token.balanceOf(holder), 5_000_000);
        assertEq(token.totalSupply(), 5_000_000);
    }

    function test_OnlyTheMinterMints() public {
        vm.expectRevert(TestToken.NotMinter.selector);
        vm.prank(holder);
        token.mint(holder, 1);
    }

    function test_TransfersAndTransfersFromAnAllowance() public {
        token.mint(holder, 100);
        vm.prank(holder);
        assertTrue(token.transfer(spender, 30));
        vm.expectEmit(address(token));
        emit Approval(holder, spender, 50);
        vm.prank(holder);
        assertTrue(token.approve(spender, 50));
        vm.prank(spender);
        assertTrue(token.transferFrom(holder, spender, 20));

        assertEq(token.balanceOf(holder), 50);
        assertEq(token.balanceOf(spender), 50);
        assertEq(token.allowance(holder, spender), 30);
    }

    function test_AnUnlimitedAllowanceStaysUnlimited() public {
        token.mint(holder, 100);
        vm.prank(holder);
        token.approve(spender, type(uint256).max);
        vm.prank(spender);
        token.transferFrom(holder, spender, 100);

        assertEq(token.allowance(holder, spender), type(uint256).max);
    }

    function test_TransfersAboveTheBalanceOrAllowanceRevert() public {
        token.mint(holder, 10);
        vm.expectRevert(abi.encodeWithSelector(TestToken.InsufficientBalance.selector, 10, 11));
        vm.prank(holder);
        token.transfer(spender, 11);
        vm.expectRevert(abi.encodeWithSelector(TestToken.InsufficientAllowance.selector, 0, 1));
        vm.prank(spender);
        token.transferFrom(holder, spender, 1);
        vm.expectRevert(TestToken.ZeroAddress.selector);
        vm.prank(holder);
        token.transfer(address(0), 1);
    }
}
