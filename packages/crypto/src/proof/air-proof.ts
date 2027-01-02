import { airIds } from "@orbinum/crypto";
import type { ProveResult } from "@orbinum/crypto";
import { Result } from "better-result";
import { keccak256 } from "viem";
import { CryptoNotLoadedError } from "../bag/open-bag.ts";
import { FIELD_MODULUS, isDigest } from "../field/digest.ts";
import { NOTE_TREE_DEPTH } from "../tree/note-tree.ts";
import type { MerklePath } from "../tree/note-tree.ts";
import type { Hex } from "../vectors/file.ts";

export const U128_LIMIT = 2n ** 128n;

export type InvalidField<E> = (field: string, expected: string) => E;

export type WitnessChecks<E> = {
  readonly value: (field: string, value: bigint) => Result<bigint, E>;
  readonly digest: (field: string, value: string) => Result<string, E>;
  readonly asset: (asset: number) => Result<number, E>;
  readonly path: (field: string, path: MerklePath) => Result<MerklePath, E>;
};

export const witnessChecks = <E>(invalid: InvalidField<E>): WitnessChecks<E> => ({
  value: (field, value) =>
    value >= 0n && value < U128_LIMIT
      ? Result.ok(value)
      : Result.err(invalid(field, "an amount from 0 to 2^128 - 1 base units")),
  digest: (field, value) =>
    isDigest(value) ? Result.ok(value) : Result.err(invalid(field, "a canonical 48-byte digest")),
  asset: (asset) =>
    Number.isInteger(asset) && asset >= 0 && asset < FIELD_MODULUS
      ? Result.ok(asset)
      : Result.err(invalid("asset", `a whole number from 0 to ${FIELD_MODULUS - 1}`)),
  path: (field, path) =>
    path.length === NOTE_TREE_DEPTH && path.every((step) => isDigest(step.sibling))
      ? Result.ok(path)
      : Result.err(
          invalid(field, `a Merkle path of ${NOTE_TREE_DEPTH} steps with digest siblings`),
        ),
});

export type AirLibrary<S> = {
  readonly proofName: string;
  readonly isStatement: (value: unknown) => value is S;
  readonly prove: (witness: string, entropy: Uint8Array) => ProveResult;
  readonly verify: (statement: string, proof: Uint8Array) => void;
};

export type AirProof<S> = {
  readonly proof: Uint8Array;
  readonly proofHash: Hex;
  readonly statement: S;
};

const notLoaded =
  (proofName: string) =>
  (cause: unknown): CryptoNotLoadedError =>
    new CryptoNotLoadedError({
      message: `The @orbinum/crypto WASM module is not loaded, so the ${proofName} proof cannot be made or checked. Load the module first, then try again.`,
      cause,
    });

export const checkLoaded = (proofName: string): Result<string, CryptoNotLoadedError> =>
  Result.try({ try: () => airIds(), catch: notLoaded(proofName) });

type ParsedJson = { readonly value: unknown };

export const parseStatement = <S, E>(
  json: string,
  isStatement: (value: unknown) => value is S,
  badStatement: (cause?: unknown) => E,
): Result<S, E> =>
  Result.try((): ParsedJson => ({ value: JSON.parse(json) }))
    .mapError((error) => badStatement(error.cause))
    .andThen(({ value }) => (isStatement(value) ? Result.ok(value) : Result.err(badStatement())));

type LibraryProof = { readonly proof: Uint8Array; readonly statement: string };

const runProver = <S, E>(
  library: AirLibrary<S>,
  witness: object,
  entropy: Uint8Array,
  refused: (cause: unknown) => E,
): Result<LibraryProof, E> =>
  Result.try((): LibraryProof => {
    const proved = library.prove(JSON.stringify(witness), entropy);
    const copy = { proof: Uint8Array.from(proved.proof), statement: proved.statement };
    proved.free();
    return copy;
  }).mapError((error) => refused(error.cause));

export type ProveErrors<B, E> = {
  readonly refused: (cause: unknown) => E;
  readonly unknownShape: (cause: B) => E;
  readonly badStatement: (cause?: unknown) => B;
};

export const proveAir = <S, B, E>(
  library: AirLibrary<S>,
  errors: ProveErrors<B, E>,
  witness: object,
  entropy: Uint8Array,
): Result<AirProof<S>, E | CryptoNotLoadedError> =>
  checkLoaded(library.proofName)
    .andThen(() => runProver(library, witness, entropy, errors.refused))
    .andThen((proved) =>
      parseStatement(proved.statement, library.isStatement, errors.badStatement)
        .map((statement) => ({
          proof: proved.proof,
          proofHash: keccak256(proved.proof),
          statement,
        }))
        .mapError(errors.unknownShape),
    );

export const verifyAir = <S, E>(
  library: AirLibrary<S>,
  statement: S,
  proof: Uint8Array,
  invalidProof: (cause: unknown) => E,
): Result<S, E | CryptoNotLoadedError> =>
  checkLoaded(library.proofName).andThen(() =>
    Result.try(() => library.verify(JSON.stringify(statement), proof))
      .map(() => statement)
      .mapError((error) => invalidProof(error.cause)),
  );
