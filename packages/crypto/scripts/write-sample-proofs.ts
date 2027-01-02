import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { initSync, proveTransfer, proveUnshield } from "@orbinum/crypto";
import { Result, TaggedError } from "better-result";
import { hexToBytes, keccak256 } from "viem";
import type { Hex } from "viem";
import { parseTransferProofVectors, parseUnshieldProofVectors } from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);
const outDir = resolve(
  process.argv[2] ?? new URL("../dist/sample-proofs/", import.meta.url).pathname,
);

const require = createRequire(import.meta.url);

class SampleProofError extends TaggedError("SampleProofError")<{
  message: string;
  cause?: unknown;
}> {}

type SampleVector = {
  readonly name: string;
  readonly witness: object;
  readonly entropy: Hex;
  readonly proofHash: Hex;
};

type Suite = {
  readonly file: string;
  readonly prefix: string;
  readonly parse: (json: string) => Result<ReadonlyArray<SampleVector>, { message: string }>;
  readonly prove: (witness: string, entropy: Uint8Array) => { readonly proof: Uint8Array };
};

const SUITES: ReadonlyArray<Suite> = [
  {
    file: "transfer-proofs.json",
    prefix: "transfer-proof",
    parse: parseTransferProofVectors,
    prove: proveTransfer,
  },
  {
    file: "unshield-proofs.json",
    prefix: "unshield-proof",
    parse: parseUnshieldProofVectors,
    prove: proveUnshield,
  },
];

const loadLibrary = (): Result<void, SampleProofError> =>
  Result.try({
    try: () => {
      initSync({
        module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")),
      });
    },
    catch: (cause) =>
      new SampleProofError({ message: "The @orbinum/crypto WASM module cannot be loaded.", cause }),
  });

const readVectors = (suite: Suite): Result<ReadonlyArray<SampleVector>, SampleProofError> =>
  Result.try({
    try: () => readFileSync(new URL(suite.file, VECTORS_DIR), "utf8"),
    catch: (cause) => new SampleProofError({ message: `${suite.file} cannot be read.`, cause }),
  }).andThen((text) =>
    suite.parse(text).mapError((error) => new SampleProofError({ message: error.message })),
  );

const checkProofHash = (
  suite: Suite,
  vector: SampleVector,
  proof: Uint8Array,
): Result<Uint8Array, SampleProofError> => {
  const hash = keccak256(proof);
  return hash === vector.proofHash
    ? Result.ok(proof)
    : Result.err(
        new SampleProofError({
          message: `${suite.file} vector "${vector.name}" gave proof hash ${hash}, not ${vector.proofHash}.`,
        }),
      );
};

const proveVector = (suite: Suite, vector: SampleVector): Result<Uint8Array, SampleProofError> =>
  Result.try({
    try: () => suite.prove(JSON.stringify(vector.witness), hexToBytes(vector.entropy)).proof,
    catch: (cause) =>
      new SampleProofError({
        message: `${suite.file} vector "${vector.name}" cannot be proved.`,
        cause,
      }),
  }).andThen((proof) => checkProofHash(suite, vector, proof));

const writeSuite = (suite: Suite): Result<void, SampleProofError> =>
  Result.gen(function* () {
    const vectors = yield* readVectors(suite);
    for (const [index, vector] of vectors.entries()) {
      const proof = yield* proveVector(suite, vector);
      const file = resolve(outDir, `${suite.prefix}-${index}.bin`);
      writeFileSync(file, proof);
      console.log(`Wrote ${file} (${proof.length} bytes, ${vector.name})`);
    }
    return Result.ok(undefined);
  });

const main = (): number =>
  Result.gen(function* () {
    yield* loadLibrary();
    mkdirSync(outDir, { recursive: true });
    for (const suite of SUITES) {
      yield* writeSuite(suite);
    }
    return Result.ok(undefined);
  }).match({
    ok: () => 0,
    err: (error) => {
      console.error(error.message);
      return 1;
    },
  });

process.exitCode = main();
