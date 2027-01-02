export const systemNow = (): number => Date.now();

export const secureRandomBytes = (length: number): Uint8Array =>
  crypto.getRandomValues(new Uint8Array(length));

export const globalFetch: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init);
