import type { SignedResultFields } from "@ghostbags/crypto";

export const TEST_POOL = "0x00000000000000000000000000000000000000aa";

export const resultFields = (
  nonce: bigint,
  overrides: Partial<SignedResultFields> = {},
): SignedResultFields => ({
  chainId: 1952n,
  pool: TEST_POOL,
  kind: "transact",
  proofHash: `0x${"11".repeat(32)}`,
  publicData: "0x0102",
  oldRoot: `0x${"22".repeat(48)}`,
  newRoot: `0x${"33".repeat(48)}`,
  nonce,
  ...overrides,
});
