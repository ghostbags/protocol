import type { LocalProver } from "./types.ts";

export const localProver = (): LocalProver => ({ type: "local" });
