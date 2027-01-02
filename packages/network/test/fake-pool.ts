import type { SignedResultFields } from "@ghostbags/crypto";
import { Result } from "better-result";
import type { Hex } from "viem";
import { concatHex, keccak256, sliceHex, stringToHex } from "viem";
import { ResultBuildError } from "../src/index.ts";
import type { BuildResult, CommitteeResult, ResultRequest } from "../src/index.ts";
import { TEST_POOL } from "./result-fields.ts";

export type FakePoolState = {
  readonly root: Hex;
  readonly nonce: bigint;
};

export const GENESIS: FakePoolState = { root: `0x${"00".repeat(48)}`, nonce: 0n };

const nextRoot = (root: Hex, value: string): Hex => {
  const hash = keccak256(concatHex([root, stringToHex(value)]));
  return concatHex([hash, sliceHex(keccak256(hash), 0, 16)]);
};

const valueOf = (request: ResultRequest): string | undefined =>
  typeof request.input === "object" &&
  request.input !== null &&
  "value" in request.input &&
  typeof request.input.value === "string"
    ? request.input.value
    : undefined;

export const fieldsFor = (state: FakePoolState, value: string): SignedResultFields => ({
  chainId: 1952n,
  pool: TEST_POOL,
  kind: "commitShields",
  proofHash: keccak256(stringToHex(value)),
  publicData: stringToHex(value),
  oldRoot: state.root,
  newRoot: nextRoot(state.root, value),
  nonce: state.nonce,
});

export const valueRequest = (value: string): ResultRequest => ({
  kind: "commitShields",
  input: { value },
});

export type FakePool = {
  readonly state: () => FakePoolState;
  readonly land: (result: CommitteeResult) => void;
  readonly build: BuildResult;
};

export const fakePool = (start: FakePoolState = GENESIS): FakePool => {
  let current = start;
  return {
    state: () => current,
    land: (result) => {
      current = { root: result.fields.newRoot, nonce: result.fields.nonce + 1n };
    },
    build: (request) => {
      const value = valueOf(request);
      return Promise.resolve(
        value === undefined
          ? Result.err(
              new ResultBuildError({
                kind: request.kind,
                message: "The test input has no string value.",
              }),
            )
          : Result.ok(fieldsFor(current, value)),
      );
    },
  };
};
