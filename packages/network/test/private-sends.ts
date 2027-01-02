import {
  appendLeaves,
  decodeTransactData,
  decodeUnshieldData,
  transactAction,
  emptySubtrees,
  noteTree,
  noteTreePath,
  noteTreeRoot,
  provePrivateSend,
} from "@ghostbags/crypto";
import type { NoteTree, SignedResultFields } from "@ghostbags/crypto";
import { noteCommitment, owner, sealTagged, selfChannel, spendingKey } from "@orbinum/crypto";
import { Result } from "better-result";
import type { Address, Hex } from "viem";
import { bytesToHex, getAddress } from "viem";
import { expect } from "vite-plus/test";
import { ChainReadError } from "../src/index.ts";
import type {
  PoolSnapshot,
  PrivateSendRequest,
  TokenTransfer,
  TransactChain,
  UnshieldQuote,
} from "../src/index.ts";

export const SEND_CHAIN_ID = 1952n;
export const SEND_POOL: Address = getAddress("0x5eed00000000000000000000000000000000a001");
export const SEND_TOKEN: Address = getAddress("0x00000000000000000000000000000000000010ce");
export const SEND_ASSET = 1;
export const NETWORK_FEE = 2000n;

const SENDER_SEED = new Uint8Array(32).fill(0x03);
const RECEIVER_SEED = new Uint8Array(32).fill(0x7f);
const NOTE_VALUE = 1_000_000n;

const blindingOf = (byte: number): string => byte.toString(16).padStart(2, "0").repeat(48);

const counterRandom = (start: number) => {
  let next = start;
  return (length: number): Uint8Array => {
    next += 1;
    return Uint8Array.from({ length }, (_, at) => (next * 31 + at) % 256);
  };
};

export type PrivateSends = {
  readonly tree: NoteTree;
  readonly leaves: ReadonlyArray<Hex>;
  readonly root: Hex;
  readonly requests: ReadonlyArray<PrivateSendRequest>;
};

const prefixed = (value: string): Hex => `0x${value}`;

export type SendChain = { readonly chainId: bigint; readonly pool: Address };

const TEST_CHAIN: SendChain = { chainId: SEND_CHAIN_ID, pool: SEND_POOL };

const sendFrom = (
  tree: NoteTree,
  leaf: number,
  fee: bigint,
  chain: SendChain,
): PrivateSendRequest => {
  const sk = spendingKey(SENDER_SEED, 0);
  const sender = owner(sk);
  const receiver = owner(spendingKey(RECEIVER_SEED, 0));
  const memo = (seed: Uint8Array, value: bigint, blinding: string): Uint8Array =>
    sealTagged(
      selfChannel(seed, 0),
      leaf + 1,
      JSON.stringify({ value: value.toString(), asset: SEND_ASSET, blinding }),
    );
  const paid = 600_000n;
  const change = NOTE_VALUE - paid - fee;
  const memos = [
    memo(RECEIVER_SEED, paid, blindingOf(0x40 + leaf)),
    memo(SENDER_SEED, change, blindingOf(0x60 + leaf)),
  ] as const;
  const proved = provePrivateSend({
    chainId: chain.chainId,
    pool: chain.pool,
    spendingKey: sk,
    inputs: [
      {
        value: NOTE_VALUE,
        blinding: blindingOf(0x10 + leaf),
        path: noteTreePath(tree, leaf).unwrap(),
      },
    ],
    outputs: [
      { value: paid, owner: receiver, blinding: blindingOf(0x40 + leaf) },
      { value: change, owner: sender, blinding: blindingOf(0x60 + leaf) },
    ],
    asset: SEND_ASSET,
    fee,
    memos,
    randomBytes: counterRandom(leaf * 100 + 1),
  }).unwrap();
  return {
    proof: bytesToHex(proved.proof),
    statement: proved.statement,
    memos: [bytesToHex(memos[0]), bytesToHex(memos[1])],
    token: SEND_TOKEN,
  };
};

export const makePrivateSends = (
  fees: ReadonlyArray<bigint>,
  chain: SendChain = TEST_CHAIN,
): PrivateSends => {
  const sender = owner(spendingKey(SENDER_SEED, 0));
  const leaves = fees.map((_, leaf) =>
    noteCommitment(NOTE_VALUE.toString(), SEND_ASSET, sender, blindingOf(0x10 + leaf)),
  );
  const tree = noteTree(leaves).unwrap();
  return {
    tree,
    root: prefixed(noteTreeRoot(tree).unwrap()),
    leaves: leaves.map(prefixed),
    requests: fees.map((fee, leaf) => sendFrom(tree, leaf, fee, chain)),
  };
};

export type FakeTransactChain = {
  readonly chain: TransactChain;
  readonly view: () => PoolSnapshot;
  readonly spend: (nullifier: Hex) => void;
  readonly land: (fields: SignedResultFields) => void;
  readonly breakReads: (broken: boolean) => void;
  readonly setAppFee: (appId: bigint, feeBps: number) => void;
  readonly refuseTransfersTo: (to: Address) => void;
  readonly transfersChecked: () => ReadonlyArray<TokenTransfer>;
};

export const PROTOCOL_FEE_BPS = 10;
export const PROTOCOL_FEE_RECIPIENT: Address = getAddress(
  "0x00000000000000000000000000000000000fee01",
);
export const APP_FEE_RECIPIENT: Address = getAddress("0x00000000000000000000000000000000000fee02");
const NO_ADDRESS: Address = getAddress("0x0000000000000000000000000000000000000000");

const feeOf = (amount: bigint, bps: number): bigint => (amount * BigInt(bps)) / 10_000n;

const quoteOf = (amount: bigint, appFeeBps: number): UnshieldQuote => {
  const protocolFee = feeOf(amount, PROTOCOL_FEE_BPS);
  const appFee = feeOf(amount, appFeeBps);
  return {
    protocolFeeBps: PROTOCOL_FEE_BPS,
    appFeeBps,
    protocolFee,
    appFee,
    netAmount: amount - protocolFee - appFee,
    protocolFeeRecipient: PROTOCOL_FEE_RECIPIENT,
    appFeeRecipient: appFeeBps === 0 ? NO_ADDRESS : APP_FEE_RECIPIENT,
  };
};

const landedNotes = (
  publicData: Hex,
): { readonly nullifiers: ReadonlyArray<Hex>; readonly commitments: ReadonlyArray<Hex> } => {
  if (transactAction(publicData).unwrap() === "privateSend") {
    const data = decodeTransactData(publicData).unwrap();
    return { nullifiers: data.nullifiers, commitments: data.commitments };
  }
  const data = decodeUnshieldData(publicData).unwrap();
  return {
    nullifiers: [data.nullifier],
    commitments: data.changeCommitment === "0x" ? [] : [data.changeCommitment],
  };
};

const same = (left: Hex, right: Hex): boolean => left.toLowerCase() === right.toLowerCase();

const unavailable = () =>
  new ChainReadError({ message: "The test chain does not answer.", cause: undefined });

const emptyRoot = (): Hex => prefixed(emptySubtrees().unwrap()[20] ?? expect.fail("No e_20."));

export const fakeTransactChain = (
  sends: Pick<PrivateSends, "tree" | "root">,
  options: { readonly nonce?: bigint } = {},
): FakeTransactChain => {
  let view: PoolSnapshot = {
    nonce: options.nonce ?? 0n,
    root: sends.root,
    tree: sends.tree,
    recentRoots: [emptyRoot(), sends.root],
  };
  let spent: ReadonlyArray<Hex> = [];
  let broken = false;
  let appFees: ReadonlyMap<bigint, number> = new Map([[1n, 20]]);
  let refused: ReadonlyArray<Address> = [];
  let checked: ReadonlyArray<TokenTransfer> = [];
  const chain: TransactChain = {
    chainId: SEND_CHAIN_ID,
    pool: SEND_POOL,
    view: () => Promise.resolve(broken ? Result.err(unavailable()) : Result.ok(view)),
    spent: (nullifiers) =>
      Promise.resolve(
        broken
          ? Result.err(unavailable())
          : Result.ok([
              spent.some((item) => same(item, nullifiers[0])),
              spent.some((item) => same(item, nullifiers[1])),
            ]),
      ),
    assetOf: (token) =>
      Promise.resolve(
        broken ? Result.err(unavailable()) : Result.ok(same(token, SEND_TOKEN) ? SEND_ASSET : 0),
      ),
    quoteUnshield: (_token, amount, appId) =>
      Promise.resolve(
        broken
          ? Result.err(unavailable())
          : Result.ok(quoteOf(amount, appId === 0n ? 0 : (appFees.get(appId) ?? 0))),
      ),
    poolCanPay: (transfer) => {
      checked = [...checked, transfer];
      return Promise.resolve(
        broken
          ? Result.err(unavailable())
          : Result.ok(!refused.some((address) => same(address, transfer.to))),
      );
    },
  };
  return {
    chain,
    view: () => view,
    spend: (nullifier) => {
      spent = [...spent, nullifier];
    },
    land: (fields) => {
      const data = landedNotes(fields.publicData);
      const tree = appendLeaves(
        view.tree,
        data.commitments.map((commitment) => commitment.slice(2)),
      ).unwrap();
      spent = [...spent, ...data.nullifiers];
      view = {
        nonce: fields.nonce + 1n,
        root: fields.newRoot,
        tree,
        recentRoots: [...view.recentRoots, fields.newRoot].slice(-100),
      };
    },
    breakReads: (value) => {
      broken = value;
    },
    setAppFee: (appId, feeBps) => {
      appFees = new Map([...appFees, [appId, feeBps]]);
    },
    refuseTransfersTo: (to) => {
      refused = [...refused, to];
    },
    transfersChecked: () => checked,
  };
};
