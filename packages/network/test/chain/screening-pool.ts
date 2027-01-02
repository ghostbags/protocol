import { Result } from "better-result";
import { expect } from "vite-plus/test";
import type { Address, Hex } from "viem";
import {
  concatHex,
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeAbiParameters,
  http,
  parseAbi,
} from "viem";
import { foundry } from "viem/chains";
import { ML_DSA_65_PRECOMPILE, readArtifact } from "./contracts.ts";

export const MIN_SHIELD = 100_000n;
const MAX_SHIELD = 100_000_000n;
const POOL_CAP = 5_000_000_000n;
const PROTOCOL_FEE_BPS = 10;
const REFUND_DELAY = 86_400;
const TAGGED_MEMO_LENGTH = 101;
const HIDDEN_OWNER_BYTES = 48;

export const TEST_TOKEN_ABI = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
]);

export const TEST_POOL_ABI = parseAbi([
  "function shield(address token, uint256 amount, bytes hiddenOwner, uint256 appId, uint16 maxAppFeeBps, bytes memo) returns (uint256 shieldId)",
  "function refund(uint256 shieldId)",
]);

const SCREENING_SETTINGS = {
  type: "tuple",
  components: [
    { name: "screenerKeyHash", type: "bytes32" },
    { name: "refundDelay", type: "uint32" },
    { name: "protocolFeeRecipient", type: "address" },
  ],
} as const;

export type ScreeningChain = {
  readonly pool: Address;
  readonly token: Address;
  readonly feeRecipient: Address;
};

const clients = (rpcUrl: string) => ({
  public: createPublicClient({ chain: foundry, transport: http(rpcUrl) }),
  test: createTestClient({ chain: foundry, mode: "anvil", transport: http(rpcUrl) }),
  wallet: createWalletClient({ chain: foundry, transport: http(rpcUrl) }),
});

const deployWith = async (
  rpcUrl: string,
  from: Address,
  source: string,
  contract: string,
  args: Hex,
): Promise<Result<Address, string>> => {
  const artifact = await readArtifact(source, contract);
  if (artifact.isErr()) {
    return artifact;
  }
  const { public: reader, wallet } = clients(rpcUrl);
  const hash = await wallet.sendTransaction({
    account: from,
    chain: foundry,
    data: concatHex([artifact.value.bytecode.object, args]),
  });
  const receipt = await reader.waitForTransactionReceipt({ hash });
  return receipt.contractAddress === null || receipt.contractAddress === undefined
    ? Result.err(`${contract} was not deployed.`)
    : Result.ok(receipt.contractAddress);
};

export const deployScreeningPool = (
  rpcUrl: string,
  owner: Address,
  screenerKeyHash: Hex,
  proofVerifier?: Address,
): Promise<Result<ScreeningChain, string>> =>
  Result.gen(async function* () {
    const stub = yield* Result.await(readArtifact("PrecompileStub.sol", "PrecompileStub"));
    await clients(rpcUrl).test.setCode({
      address: ML_DSA_65_PRECOMPILE,
      bytecode: stub.deployedBytecode.object,
    });
    const token = yield* Result.await(
      deployWith(rpcUrl, owner, "TestToken.sol", "TestToken", "0x"),
    );
    const ghostPass = yield* Result.await(
      deployWith(rpcUrl, owner, "GhostPass.sol", "GhostPass", "0x"),
    );
    const settings = yield* Result.await(
      deployWith(
        rpcUrl,
        owner,
        "FixedPoolSettings.sol",
        "FixedPoolSettings",
        encodeAbiParameters(
          [
            { type: "address[]" },
            { type: "uint64" },
            { type: "uint64" },
            { type: "uint64" },
            { type: "uint16" },
            { type: "bool" },
            SCREENING_SETTINGS,
          ],
          [
            [token],
            MIN_SHIELD,
            MAX_SHIELD,
            POOL_CAP,
            PROTOCOL_FEE_BPS,
            false,
            { screenerKeyHash, refundDelay: REFUND_DELAY, protocolFeeRecipient: owner },
          ],
        ),
      ),
    );
    const pool = yield* Result.await(
      deployWith(
        rpcUrl,
        owner,
        "GhostPool.sol",
        "GhostPool",
        encodeAbiParameters(
          [{ type: "address" }, { type: "address" }, { type: "address" }],
          [settings, ghostPass, proofVerifier ?? ghostPass],
        ),
      ),
    );
    return Result.ok({ pool, token, feeRecipient: owner });
  });

const HIDDEN_OWNER: Hex = `0x${"00".repeat(HIDDEN_OWNER_BYTES)}`;
const TAGGED_MEMO: Hex = `0x11${"00".repeat(TAGGED_MEMO_LENGTH - 1)}`;

export type ShieldNoteBytes = {
  readonly hiddenOwner: Hex;
  readonly memo: Hex;
};

export const shieldFrom = async (
  rpcUrl: string,
  chain: ScreeningChain,
  owner: Address,
  depositor: Address,
  note: ShieldNoteBytes = { hiddenOwner: HIDDEN_OWNER, memo: TAGGED_MEMO },
): Promise<void> => {
  const { public: reader, wallet } = clients(rpcUrl);
  const send = async (hash: Hex): Promise<void> => {
    const receipt = await reader.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe("success");
  };
  await send(
    await wallet.writeContract({
      account: owner,
      chain: foundry,
      address: chain.token,
      abi: TEST_TOKEN_ABI,
      functionName: "mint",
      args: [depositor, MIN_SHIELD],
    }),
  );
  await send(
    await wallet.writeContract({
      account: depositor,
      chain: foundry,
      address: chain.token,
      abi: TEST_TOKEN_ABI,
      functionName: "approve",
      args: [chain.pool, MIN_SHIELD],
    }),
  );
  await send(
    await wallet.writeContract({
      account: depositor,
      chain: foundry,
      address: chain.pool,
      abi: TEST_POOL_ABI,
      functionName: "shield",
      args: [chain.token, MIN_SHIELD, note.hiddenOwner, 0n, 0, note.memo],
    }),
  );
};
