import { Result } from "better-result";
import type {
  Address,
  Hex,
  HttpTransport,
  PrivateKeyAccount,
  PublicClient,
  TransactionReceipt,
  WalletClient,
} from "viem";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  http,
} from "viem";
import { nonceManager, privateKeyToAccount } from "viem/accounts";
import { POOL_ABI, TOKEN_ABI } from "./abis.ts";

export type ChainWallet = WalletClient<HttpTransport, undefined, PrivateKeyAccount>;

export const chainReader = (rpcUrl: string): PublicClient =>
  createPublicClient({ transport: http(rpcUrl, { retryCount: 5 }) });

export const chainWallet = (rpcUrl: string, key: Hex): ChainWallet =>
  createWalletClient({
    account: privateKeyToAccount(key, { nonceManager }),
    transport: http(rpcUrl, { retryCount: 5 }),
  });

export const sendAndWait = async (
  rpcUrl: string,
  send: () => Promise<Hex>,
): Promise<Result<TransactionReceipt, string>> => {
  const sent = await Result.tryPromise(async () =>
    chainReader(rpcUrl).waitForTransactionReceipt({ hash: await send() }),
  );
  if (sent.isErr()) {
    return Result.err(`A transaction was not sent: ${errorText(sent.error.cause)}`);
  }
  return sent.value.status === "success"
    ? Result.ok(sent.value)
    : Result.err(`The transaction ${sent.value.transactionHash} reverted.`);
};

export const errorText = (cause: unknown): string =>
  cause instanceof BaseError ? cause.shortMessage : String(cause);

export const revertName = (cause: unknown): string | undefined => {
  const reverted =
    cause instanceof BaseError
      ? cause.walk((error) => error instanceof ContractFunctionRevertedError)
      : undefined;
  return reverted instanceof ContractFunctionRevertedError ? reverted.data?.errorName : undefined;
};

export const sendOkb = (
  rpcUrl: string,
  funderKey: Hex,
  to: Address,
  value: bigint,
): Promise<Result<TransactionReceipt, string>> =>
  sendAndWait(rpcUrl, () =>
    chainWallet(rpcUrl, funderKey).sendTransaction({ chain: null, to, value }),
  );

export const mintTokens = (
  rpcUrl: string,
  minterKey: Hex,
  token: Address,
  to: Address,
  amount: bigint,
): Promise<Result<TransactionReceipt, string>> =>
  sendAndWait(rpcUrl, () =>
    chainWallet(rpcUrl, minterKey).writeContract({
      chain: null,
      address: token,
      abi: TOKEN_ABI,
      functionName: "mint",
      args: [to, amount],
    }),
  );

export const tokenBalance = (rpcUrl: string, token: Address, account: Address): Promise<bigint> =>
  chainReader(rpcUrl).readContract({
    address: token,
    abi: TOKEN_ABI,
    functionName: "balanceOf",
    args: [account],
  });

export type RefundAttempt =
  | { readonly status: "refunded"; readonly transactionHash: Hex }
  | { readonly status: "refused"; readonly reason: string };

export const refundShield = async (
  rpcUrl: string,
  depositorKey: Hex,
  pool: Address,
  shieldId: bigint,
): Promise<Result<RefundAttempt, string>> => {
  const wallet = chainWallet(rpcUrl, depositorKey);
  const simulated = await Result.tryPromise(() =>
    chainReader(rpcUrl).simulateContract({
      account: wallet.account,
      address: pool,
      abi: POOL_ABI,
      functionName: "refund",
      args: [shieldId],
    }),
  );
  if (simulated.isErr()) {
    const reason = revertName(simulated.error.cause);
    return reason === undefined
      ? Result.err(
          `The refund of shield ${shieldId} was not simulated: ${errorText(simulated.error.cause)}`,
        )
      : Result.ok({ status: "refused", reason });
  }
  const sent = await sendAndWait(rpcUrl, () => wallet.writeContract(simulated.value.request));
  return sent.map(({ transactionHash }) => ({ status: "refunded", transactionHash }) as const);
};
