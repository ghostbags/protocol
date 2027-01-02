import type { GhostClientData } from "../client/create-ghost-client.ts";

export type GhostActions = Readonly<Record<never, never>>;

export const ghostActions = (_client: GhostClientData): GhostActions => ({});
