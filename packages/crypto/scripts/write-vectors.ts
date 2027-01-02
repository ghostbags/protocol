import { mkdirSync, writeFileSync } from "node:fs";
import {
  APP_KEY_CASES,
  APP_KEYS_SUITE,
  APP_REGISTRATION_CASES,
  APP_REGISTRATIONS_SUITE,
  appKeyVectorFile,
  appRegistrationVectorFile,
  COMMITTEE_SIGNATURE_CASES,
  COMMITTEE_SIGNATURES_SUITE,
  committeeSignatureVectorFile,
  formatVectorFile,
  PRECOMPILE_SIGNATURE_CASES,
  PRECOMPILE_SIGNATURES_SUITE,
  precompileSignatureVectorFile,
  RESULT_DIGEST_CASES,
  RESULT_DIGESTS_SUITE,
  resultDigestVectorFile,
} from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);

const files = [
  {
    name: `${APP_KEYS_SUITE}.json`,
    text: formatVectorFile(appKeyVectorFile(APP_KEY_CASES)),
  },
  {
    name: `${APP_REGISTRATIONS_SUITE}.json`,
    text: formatVectorFile(appRegistrationVectorFile(APP_REGISTRATION_CASES)),
  },
  {
    name: `${COMMITTEE_SIGNATURES_SUITE}.json`,
    text: formatVectorFile(committeeSignatureVectorFile(COMMITTEE_SIGNATURE_CASES)),
  },
  {
    name: `${PRECOMPILE_SIGNATURES_SUITE}.json`,
    text: formatVectorFile(precompileSignatureVectorFile(PRECOMPILE_SIGNATURE_CASES)),
  },
  {
    name: `${RESULT_DIGESTS_SUITE}.json`,
    text: formatVectorFile(resultDigestVectorFile(RESULT_DIGEST_CASES)),
  },
];

mkdirSync(VECTORS_DIR, { recursive: true });
for (const file of files) {
  writeFileSync(new URL(file.name, VECTORS_DIR), file.text);
  console.log(`Wrote vectors/${file.name}`);
}
