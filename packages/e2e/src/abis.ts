import { parseAbi } from "viem";

export const TOKEN_ABI = parseAbi([
  "function mint(address to, uint256 amount)",
  "function balanceOf(address account) view returns (uint256)",
]);

export const POOL_ABI = parseAbi([
  "function refund(uint256 shieldId)",
  "error NotDepositor(uint256 shieldId, address caller)",
  "error RefundNotAvailable(uint256 shieldId, uint256 availableAt)",
  "error ShieldNotRefundable(uint256 shieldId, uint8 status)",
  "error UnknownShield(uint256 shieldId)",
]);
