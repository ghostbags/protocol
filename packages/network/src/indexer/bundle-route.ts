import { Hono } from "hono";
import type { Hex } from "viem";
import type { BundleIndex, BundleRecord } from "./bundles.ts";
import { findBundle } from "./bundles.ts";

export const BUNDLE_PATH = "/bundle/:ghostAddress";

export type WireBundle = {
  readonly ghostAddress: string;
  readonly keyBundle: Hex;
  readonly commitment: Hex;
  readonly blockNumber: string;
  readonly transactionHash: Hex;
};

export type BundleRouteDeps = {
  readonly bundles: () => BundleIndex;
};

export const encodeBundle = (record: BundleRecord): WireBundle => ({
  ghostAddress: record.ghostAddress,
  keyBundle: record.keyBundle,
  commitment: record.commitment,
  blockNumber: record.blockNumber.toString(),
  transactionHash: record.transactionHash,
});

export const bundleRoutes = (deps: BundleRouteDeps) =>
  new Hono().get(BUNDLE_PATH, (c) =>
    findBundle(deps.bundles(), c.req.param("ghostAddress")).match<Response>({
      ok: (record) => c.json(encodeBundle(record)),
      err: (error) =>
        error.match({
          InvalidGhostAddressError: ({ message, reason }) =>
            c.json({ error: "InvalidGhostAddress", message, reason }, 400),
          BundleNotFoundError: ({ message }) => c.json({ error: "BundleNotFound", message }, 404),
        }),
    }),
  );
