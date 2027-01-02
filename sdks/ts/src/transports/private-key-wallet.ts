import { Result } from "better-result";
import { createWalletClient, hexToBigInt, isAddress, isAddressEqual, isHex } from "viem";
import type { Address, Hex } from "viem";
import { createNonceManager, privateKeyToAccount } from "viem/accounts";
import { jsonRpc } from "viem/nonce";
import { InvalidPrivateKeyError } from "../errors/invalid-private-key-error.ts";
import { InvalidWalletRequestError } from "../errors/invalid-wallet-request-error.ts";
import { NoWalletAccountError } from "../errors/no-wallet-account-error.ts";
import { throwOnErrorSync } from "../shell/throw-on-error.ts";
import { toViemTransport } from "./to-viem-transport.ts";
import type { Eip1193Provider, ServiceTransport } from "./types.ts";

export type WalletRequest = { readonly method: string; readonly params?: unknown };

type RpcValue =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<RpcValue>
  | { readonly [key: string]: RpcValue };

type TransactionRequest = {
  readonly to: Address | undefined;
  readonly data: Hex | undefined;
  readonly value: bigint | undefined;
  readonly gas: bigint | undefined;
};

const PRIVATE_KEY = /^0x[0-9a-fA-F]{64}$/u;

const invalidKey = (): InvalidPrivateKeyError =>
  new InvalidPrivateKeyError({
    message: "The private key is not a secp256k1 private key: 0x and 64 hex digits.",
  });

const checkedKey = (privateKey: string): Result<Hex, InvalidPrivateKeyError> =>
  PRIVATE_KEY.test(privateKey) && isHex(privateKey)
    ? Result.try({ try: () => privateKeyToAccount(privateKey), catch: invalidKey }).map(
        () => privateKey,
      )
    : Result.err(invalidKey());

const stringOf = (record: object, key: string): string | undefined => {
  const value: unknown = Object.getOwnPropertyDescriptor(record, key)?.value;
  return typeof value === "string" ? value : undefined;
};

const hexOf = (record: object, key: string): Hex | undefined => {
  const value = stringOf(record, key);
  return value !== undefined && isHex(value) ? value : undefined;
};

const addressOf = (record: object, key: string): Address | undefined => {
  const value = stringOf(record, key);
  return value !== undefined && isAddress(value, { strict: false }) ? value : undefined;
};

const quantityOf = (record: object, key: string): bigint | undefined => {
  const value = hexOf(record, key);
  return value === undefined ? undefined : hexToBigInt(value);
};

const notThisAccount = (account: Address): NoWalletAccountError =>
  new NoWalletAccountError({
    message: `The wallet has only the account ${account}. Send the transaction from it.`,
  });

const invalidTransaction = (): InvalidWalletRequestError =>
  new InvalidWalletRequestError({
    method: "eth_sendTransaction",
    message: "eth_sendTransaction takes a list with one transaction object as its params.",
  });

const toTransaction = (
  account: Address,
  params: unknown,
): Result<TransactionRequest, InvalidWalletRequestError | NoWalletAccountError> => {
  const transaction: unknown = Array.isArray(params) ? params.at(0) : undefined;
  if (typeof transaction !== "object" || transaction === null) {
    return Result.err(invalidTransaction());
  }
  const from = addressOf(transaction, "from");
  return from !== undefined && !isAddressEqual(from, account)
    ? Result.err(notThisAccount(account))
    : Result.ok({
        to: addressOf(transaction, "to"),
        data: hexOf(transaction, "data"),
        value: quantityOf(transaction, "value"),
        gas: quantityOf(transaction, "gas"),
      });
};

const checkedTransaction = throwOnErrorSync(toTransaction);

const withoutUndefined = ({ to, data, value, gas }: TransactionRequest) => ({
  ...(to === undefined ? null : { to }),
  ...(data === undefined ? null : { data }),
  ...(value === undefined ? null : { value }),
  ...(gas === undefined ? null : { gas }),
});

const walletProvider = (privateKey: Hex, transport: ServiceTransport): Eip1193Provider => {
  const account = privateKeyToAccount(privateKey, {
    nonceManager: createNonceManager({ source: jsonRpc() }),
  });
  const viemTransport = toViemTransport(transport);
  const rpc = viemTransport({});
  const wallet = createWalletClient({ account, transport: viemTransport });
  return {
    request: async ({ method, params }: WalletRequest): Promise<RpcValue> => {
      switch (method) {
        case "eth_accounts":
        case "eth_requestAccounts":
          return [account.address];
        case "eth_sendTransaction":
          return Promise.resolve(params)
            .then((raw) => checkedTransaction(account.address, raw))
            .then((transaction) =>
              wallet.sendTransaction({ ...withoutUndefined(transaction), chain: null }),
            );
        default:
          return rpc.request({ method, params });
      }
    },
  };
};

const privateKeyWalletResult = (
  privateKey: string,
  transport: ServiceTransport,
): Result<Eip1193Provider, InvalidPrivateKeyError> =>
  checkedKey(privateKey).map((key) => walletProvider(key, transport));

export type PrivateKeyWalletErrorType = InvalidPrivateKeyError;

export const privateKeyWallet: (
  privateKey: string,
  transport: ServiceTransport,
) => Eip1193Provider = throwOnErrorSync(privateKeyWalletResult);
