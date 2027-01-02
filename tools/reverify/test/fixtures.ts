import { readFileSync } from "node:fs";
import type { Hex } from "viem";

export type RecordedLog = {
  readonly address: Hex;
  readonly topics: ReadonlyArray<Hex>;
  readonly data: Hex;
  readonly blockNumber: string;
  readonly transactionHash: Hex;
  readonly logIndex: number;
};

export type RecordedTransaction = {
  readonly hash: Hex;
  readonly blockNumber: string;
  readonly to: Hex;
  readonly input: Hex;
};

export type RecordedPool = {
  readonly chainId: number;
  readonly pool: Hex;
  readonly fromBlock: string;
  readonly toBlock: string;
  readonly currentRoot: Hex;
  readonly transactions: ReadonlyArray<RecordedTransaction>;
  readonly logs: ReadonlyArray<RecordedLog>;
};

const isRecordedPool = (value: unknown): value is RecordedPool =>
  typeof value === "object" &&
  value !== null &&
  "pool" in value &&
  "transactions" in value &&
  Array.isArray(value.transactions) &&
  "logs" in value &&
  Array.isArray(value.logs);

const readPool = (name: string): RecordedPool => {
  const value: unknown = JSON.parse(
    readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), "utf8"),
  );
  return isRecordedPool(value)
    ? value
    : {
        chainId: 0,
        pool: "0x",
        fromBlock: "0",
        toBlock: "0",
        currentRoot: "0x",
        transactions: [],
        logs: [],
      };
};

export const PRIVATE_SEND_POOL = readPool("testnet-private-send-pool");

export const SHIELD_POOL = readPool("testnet-shield-pool");

export const TESTNET_PROOF = new Uint8Array(
  readFileSync(new URL("fixtures/testnet-proof-0x2bfd15a6.bin", import.meta.url)),
);

export const transaction = (pool: RecordedPool, hashPrefix: string): RecordedTransaction =>
  pool.transactions.find((recorded) => recorded.hash.startsWith(hashPrefix)) ?? {
    hash: "0x",
    blockNumber: "0",
    to: "0x",
    input: "0x",
  };
