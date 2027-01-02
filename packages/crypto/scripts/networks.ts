import { Result, TaggedError } from "better-result";
import { hexToBytes, isHex } from "viem";

export const NETWORKS = {
  testnet: { chainId: 1952, envPrefix: "TESTNET" },
  mainnet: { chainId: 196, envPrefix: "MAINNET" },
} as const;

export type Network = keyof typeof NETWORKS;

export const isNetwork = (name: string | undefined): name is Network =>
  name === "testnet" || name === "mainnet";

export class MissingSeedError extends TaggedError("MissingSeedError")<{
  variable: string;
  message: string;
}> {}

export const readSeed = (variable: string): Result<Uint8Array, MissingSeedError> => {
  const value = process.env[variable] ?? "";
  return isHex(value, { strict: true }) && value.length > 2
    ? Result.ok(hexToBytes(value))
    : Result.err(
        new MissingSeedError({
          variable,
          message: `${variable} must be set to a 0x-prefixed hex seed.`,
        }),
      );
};
