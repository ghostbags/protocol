import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync } from "@orbinum/crypto";
import {
  ACCOUNT_EXECUTE_CASES,
  ACCOUNT_EXECUTES_SUITE,
  accountExecuteVectorFile,
  ADMIN_ACTION_CASES,
  ADMIN_ACTIONS_SUITE,
  adminActionVectorFile,
  APP_CHANGE_CASES,
  APP_CHANGES_SUITE,
  appChangeVectorFile,
  APP_KEY_CASES,
  APP_KEYS_SUITE,
  APP_REGISTRATION_CASES,
  APP_REGISTRATIONS_SUITE,
  appKeyVectorFile,
  appRegistrationVectorFile,
  BAG_SEED_CASES,
  BAG_SEEDS_SUITE,
  bagSeedVectorFile,
  BUNDLE_COMMITMENT_CASES,
  BUNDLE_COMMITMENTS_SUITE,
  bundleCommitmentVectorFile,
  COMMIT_SHIELDS_CASES,
  COMMIT_SHIELDS_SUITE,
  commitShieldsVectorFile,
  COMMITTEE_SIGNATURE_CASES,
  COMMITTEE_SIGNATURES_SUITE,
  committeeSignatureVectorFile,
  EMPTY_SUBTREES_SUITE,
  emptySubtreeVectorFile,
  formatVectorFile,
  NOTE_TREE_CASES,
  NOTE_TREES_SUITE,
  noteTreeVectorFile,
  PAYMENT_MEMO_CASES,
  PAYMENT_MEMOS_SUITE,
  paymentMemoVectorFile,
  PRECOMPILE_SIGNATURE_CASES,
  PRECOMPILE_SIGNATURES_SUITE,
  precompileSignatureVectorFile,
  RESULT_DIGEST_CASES,
  RESULT_DIGESTS_SUITE,
  resultDigestVectorFile,
  SCREENING_BATCH_CASES,
  SCREENING_BATCHES_SUITE,
  screeningBatchVectorFile,
  SHIELD_NOTE_CASES,
  SHIELD_NOTES_SUITE,
  shieldNoteVectorFile,
  TRANSFER_PROOF_CASES,
  TRANSFER_PROOFS_SUITE,
  transferProofVectorFile,
  UNSHIELD_PROOF_CASES,
  UNSHIELD_PROOFS_SUITE,
  unshieldProofVectorFile,
  VIEW_KEY_CASES,
  VIEW_KEYS_SUITE,
  viewKeyVectorFile,
} from "../src/index.ts";

const VECTORS_DIR = new URL("../../../vectors/", import.meta.url);

const require = createRequire(import.meta.url);
initSync({ module: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });

const files = [
  {
    name: `${ACCOUNT_EXECUTES_SUITE}.json`,
    text: formatVectorFile(accountExecuteVectorFile(ACCOUNT_EXECUTE_CASES)),
  },
  {
    name: `${ADMIN_ACTIONS_SUITE}.json`,
    text: formatVectorFile(adminActionVectorFile(ADMIN_ACTION_CASES)),
  },
  {
    name: `${APP_CHANGES_SUITE}.json`,
    text: formatVectorFile(appChangeVectorFile(APP_CHANGE_CASES)),
  },
  {
    name: `${APP_KEYS_SUITE}.json`,
    text: formatVectorFile(appKeyVectorFile(APP_KEY_CASES)),
  },
  {
    name: `${APP_REGISTRATIONS_SUITE}.json`,
    text: formatVectorFile(appRegistrationVectorFile(APP_REGISTRATION_CASES)),
  },
  {
    name: `${BAG_SEEDS_SUITE}.json`,
    text: formatVectorFile(await bagSeedVectorFile(BAG_SEED_CASES)),
  },
  {
    name: `${BUNDLE_COMMITMENTS_SUITE}.json`,
    text: formatVectorFile(bundleCommitmentVectorFile(BUNDLE_COMMITMENT_CASES)),
  },
  {
    name: `${COMMIT_SHIELDS_SUITE}.json`,
    text: formatVectorFile(commitShieldsVectorFile(COMMIT_SHIELDS_CASES)),
  },
  {
    name: `${COMMITTEE_SIGNATURES_SUITE}.json`,
    text: formatVectorFile(committeeSignatureVectorFile(COMMITTEE_SIGNATURE_CASES)),
  },
  {
    name: `${EMPTY_SUBTREES_SUITE}.json`,
    text: formatVectorFile(emptySubtreeVectorFile()),
  },
  {
    name: `${NOTE_TREES_SUITE}.json`,
    text: formatVectorFile(noteTreeVectorFile(NOTE_TREE_CASES)),
  },
  {
    name: `${PAYMENT_MEMOS_SUITE}.json`,
    text: formatVectorFile(paymentMemoVectorFile(PAYMENT_MEMO_CASES)),
  },
  {
    name: `${PRECOMPILE_SIGNATURES_SUITE}.json`,
    text: formatVectorFile(precompileSignatureVectorFile(PRECOMPILE_SIGNATURE_CASES)),
  },
  {
    name: `${RESULT_DIGESTS_SUITE}.json`,
    text: formatVectorFile(resultDigestVectorFile(RESULT_DIGEST_CASES)),
  },
  {
    name: `${SCREENING_BATCHES_SUITE}.json`,
    text: formatVectorFile(screeningBatchVectorFile(SCREENING_BATCH_CASES)),
  },
  {
    name: `${SHIELD_NOTES_SUITE}.json`,
    text: formatVectorFile(shieldNoteVectorFile(SHIELD_NOTE_CASES)),
  },
  {
    name: `${TRANSFER_PROOFS_SUITE}.json`,
    text: formatVectorFile(transferProofVectorFile(TRANSFER_PROOF_CASES)),
  },
  {
    name: `${UNSHIELD_PROOFS_SUITE}.json`,
    text: formatVectorFile(unshieldProofVectorFile(UNSHIELD_PROOF_CASES)),
  },
  {
    name: `${VIEW_KEYS_SUITE}.json`,
    text: formatVectorFile(viewKeyVectorFile(VIEW_KEY_CASES)),
  },
];

mkdirSync(VECTORS_DIR, { recursive: true });
for (const file of files) {
  writeFileSync(new URL(file.name, VECTORS_DIR), file.text);
  console.log(`Wrote vectors/${file.name}`);
}
