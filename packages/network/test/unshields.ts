import { noteTreePath, proveUnshield } from "@ghostbags/crypto";
import type { NoteTree } from "@ghostbags/crypto";
import { owner, sealTagged, selfChannel, spendingKey } from "@orbinum/crypto";
import type { Address } from "viem";
import { bytesToHex, getAddress } from "viem";
import type { UnshieldRequest } from "../src/index.ts";
import { NETWORK_FEE, SEND_ASSET, SEND_CHAIN_ID, SEND_POOL, SEND_TOKEN } from "./private-sends.ts";
import type { SendChain } from "./private-sends.ts";

export const NOTE_VALUE = 1_000_000n;
export const UNSHIELD_RECIPIENT: Address = getAddress("0x00000000000000000000000000000000000f4e5d");

const BAG_SEED = new Uint8Array(32).fill(0x03);

const blindingOf = (byte: number): string => byte.toString(16).padStart(2, "0").repeat(48);

const counterRandom = (start: number) => {
  let next = start;
  return (length: number): Uint8Array => {
    next += 1;
    return Uint8Array.from({ length }, (_, at) => (next * 31 + at) % 256);
  };
};

export type UnshieldOptions = {
  readonly amount?: bigint;
  readonly fee?: bigint;
  readonly appId?: bigint;
  readonly maxAppFeeBps?: number;
  readonly recipient?: Address;
  readonly chain?: SendChain;
};

export const unshieldFrom = (
  tree: NoteTree,
  leaf: number,
  options: UnshieldOptions = {},
): UnshieldRequest => {
  const sk = spendingKey(BAG_SEED, 0);
  const fee = options.fee ?? NETWORK_FEE;
  const amount = options.amount ?? 600_000n;
  const changeValue = NOTE_VALUE - amount - fee;
  const changeBlinding = blindingOf(0x70 + leaf);
  const changeMemo =
    changeValue === 0n
      ? new Uint8Array()
      : sealTagged(
          selfChannel(BAG_SEED, 0),
          leaf + 50,
          JSON.stringify({
            value: changeValue.toString(),
            asset: SEND_ASSET,
            blinding: changeBlinding,
          }),
        );
  const chain = options.chain ?? { chainId: SEND_CHAIN_ID, pool: SEND_POOL };
  const appId = options.appId ?? 1n;
  const maxAppFeeBps = options.maxAppFeeBps ?? 30;
  const proved = proveUnshield({
    chainId: chain.chainId,
    pool: chain.pool,
    appId,
    maxAppFeeBps,
    token: SEND_TOKEN,
    changeMemo,
    spendingKey: sk,
    note: {
      value: NOTE_VALUE,
      blinding: blindingOf(0x10 + leaf),
      path: noteTreePath(tree, leaf).unwrap(),
    },
    asset: SEND_ASSET,
    amount,
    fee,
    recipient: options.recipient ?? UNSHIELD_RECIPIENT,
    change: changeValue === 0n ? undefined : { owner: owner(sk), blinding: changeBlinding },
    randomBytes: counterRandom(leaf * 100 + 7),
  }).unwrap();
  return {
    proof: bytesToHex(proved.proof),
    statement: proved.statement,
    token: SEND_TOKEN,
    appId,
    maxAppFeeBps,
    changeMemo: bytesToHex(changeMemo),
  };
};
