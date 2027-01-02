import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { concatBytes } from "./ml-dsa-65.ts";
import type { Signer } from "./ml-dsa-65.ts";

export const SLH_DSA_SEED_LENGTH = 48;

export const SLH_DSA_SIGNER: Signer = {
  keygen: (seed) => slh_dsa_sha2_128s.keygen(seed),
  sign: (message, secretKey) => slh_dsa_sha2_128s.sign(message, secretKey, { extraEntropy: false }),
  encodeInput: (publicKey, signature, message) => concatBytes(publicKey, message, signature),
};
