import { mkdirSync, writeFileSync } from "node:fs";
import {
  formatVectorFile,
  PRECOMPILE_SIGNATURE_CASES,
  PRECOMPILE_SIGNATURES_SUITE,
  precompileSignatureVectorFile,
} from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);

const files = [
  {
    name: `${PRECOMPILE_SIGNATURES_SUITE}.json`,
    text: formatVectorFile(precompileSignatureVectorFile(PRECOMPILE_SIGNATURE_CASES)),
  },
];

mkdirSync(VECTORS_DIR, { recursive: true });
for (const file of files) {
  writeFileSync(new URL(file.name, VECTORS_DIR), file.text);
  console.log(`Wrote vectors/${file.name}`);
}
