import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

export type KeyPair = { readonly publicKey: Uint8Array; readonly secretKey: Uint8Array };

export type Signer = {
  readonly keygen: (seed: Uint8Array) => KeyPair;
  readonly sign: (message: Uint8Array, secretKey: Uint8Array) => Uint8Array;
  readonly encodeInput: (
    publicKey: Uint8Array,
    signature: Uint8Array,
    message: Uint8Array,
  ) => Uint8Array;
};

export const concatBytes = (...parts: ReadonlyArray<Uint8Array>): Uint8Array =>
  new Uint8Array(parts.flatMap((part) => [...part]));

export const ML_DSA_65_SIGNER: Signer = {
  keygen: (seed) => ml_dsa65.keygen(seed),
  sign: (message, secretKey) => ml_dsa65.sign(message, secretKey, { extraEntropy: false }),
  encodeInput: (publicKey, signature, message) => concatBytes(publicKey, signature, message),
};
