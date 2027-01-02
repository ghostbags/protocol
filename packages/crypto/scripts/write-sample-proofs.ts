import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { initSync, proveTransfer } from "@orbinum/crypto";
import { hexToBytes, keccak256 } from "viem";
import { parseTransferProofVectors } from "../src/index.ts";

const VECTOR_FILE = new URL("../../../vectors/transfer-proofs.json", import.meta.url);
const outDir = resolve(
  process.argv[2] ?? new URL("../dist/sample-proofs/", import.meta.url).pathname,
);

const require = createRequire(import.meta.url);
initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });

const vectors = parseTransferProofVectors(readFileSync(VECTOR_FILE, "utf8")).match({
  ok: (parsed) => parsed,
  err: (error) => {
    console.error(error.message);
    return process.exit(1);
  },
});

mkdirSync(outDir, { recursive: true });
vectors.forEach((vector, index) => {
  const { proof } = proveTransfer(JSON.stringify(vector.witness), hexToBytes(vector.entropy));
  const hash = keccak256(proof);
  if (hash !== vector.proofHash) {
    console.error(`Vector ${index} gave proof hash ${hash}, not ${vector.proofHash}.`);
    process.exit(1);
  }
  const file = resolve(outDir, `transfer-proof-${index}.bin`);
  writeFileSync(file, proof);
  console.log(`Wrote ${file} (${proof.length} bytes, ${vector.name})`);
});
