import { setTimeout as sleep } from "node:timers/promises";
import { Result } from "better-result";
import { bagBalance, createBagSeed, deriveAppKey, isGhostBagsError, openBag } from "@ghostbags/sdk";
import type { Bag, BagState, GhostClient } from "@ghostbags/sdk";
import {
  getShieldStatus,
  prepareRegisterApp,
  prepareRegisterBundle,
  prepareShield,
  scanBag,
  submitRegisterApp,
  submitRegisterBundle,
  submitShield,
} from "@ghostbags/sdk/actions";
import type { ShieldPlan, ShieldStatus, SubmitShieldReturnType } from "@ghostbags/sdk/actions";
import type { Address } from "viem";
import { expect } from "vite-plus/test";
import { tokenBalance } from "../src/chain.ts";
import { ghostClient } from "../src/start-stack.ts";
import type { Stack, Wallet } from "../src/stack.ts";

export type Actor = {
  readonly name: string;
  readonly bag: Bag;
  readonly wallet: Wallet;
  readonly client: GhostClient;
};

const bagStates = new Map<string, BagState>();

export const stateOf = (actor: Actor): BagState =>
  bagStates.get(actor.name) ?? expect.fail(`${actor.name} has no Bag state`);

export const keepState = (actor: Actor, state: BagState): void => {
  bagStates.set(actor.name, state);
};

export type App = {
  readonly appId: number;
  readonly feeBps: number;
  readonly feeRecipient: Address;
  readonly seed: Uint8Array;
  readonly holder: Wallet;
};

const POLL_MS = 500;
const RPC_ATTEMPTS = 10;

export const stepTimeoutMs = (stack: Stack): number =>
  stack.network === "local" ? 60_000 : 300_000;

export const waitFor = async (
  stack: Stack,
  what: string,
  check: () => Promise<boolean>,
): Promise<void> => {
  const deadline = Date.now() + stepTimeoutMs(stack);
  while (Date.now() < deadline) {
    const checked = await Result.tryPromise(check);
    if (checked.isOk() && checked.value) {
      return;
    }
    await sleep(stack.network === "local" ? POLL_MS / 5 : POLL_MS * 4);
  }
  expect.fail(`Timed out: ${what}`);
};

export const readAgain = async <Value>(
  stack: Stack,
  what: string,
  read: () => Promise<Value>,
): Promise<Value> => {
  const box: { value?: Value } = {};
  await waitFor(stack, what, async () => {
    box.value = await read();
    return true;
  });
  return box.value ?? expect.fail(what);
};

export const readUntil = async <Value>(
  stack: Stack,
  what: string,
  read: () => Promise<Value>,
  accept: (value: Value) => boolean,
): Promise<Value> => {
  const box: { value?: Value } = {};
  await waitFor(stack, what, async () => {
    box.value = await read();
    return accept(box.value);
  });
  return box.value ?? expect.fail(what);
};

export const balanceOf = (stack: Stack, account: Address, expected: bigint): Promise<bigint> =>
  readUntil(
    stack,
    `${account} holds ${expected} token base units`,
    () => tokenBalance(stack.rpcUrl, stack.token, account),
    (balance) => balance === expected,
  );

const isRpcFailure = (error: unknown): boolean =>
  isGhostBagsError(error) && error._tag === "RpcRequestError";

export const againOnRpcFailure = <Value>(
  stack: Stack,
  run: () => Promise<Value>,
  attempt = 1,
): Promise<Value> =>
  run().catch((error: unknown) =>
    !isRpcFailure(error) || attempt >= RPC_ATTEMPTS
      ? Promise.reject(error)
      : sleep(stack.network === "local" ? POLL_MS / 5 : POLL_MS * 4).then(() =>
          againOnRpcFailure(stack, run, attempt + 1),
        ),
  );

export const newWallet = async (stack: Stack, tokens: bigint): Promise<Wallet> => {
  const made = await stack.newWallet(tokens);
  return made.isOk() ? made.value : expect.fail(made.error.message);
};

export const newActor = async (
  stack: Stack,
  name: string,
  tokens: bigint,
  app: App | undefined,
): Promise<Actor> => {
  const wallet = await newWallet(stack, tokens);
  const bag = openBag(createBagSeed());
  const client = ghostClient(stack, {
    wallet,
    ...(app === undefined ? null : { appId: app.appId }),
  });
  const actor = { name, bag, wallet, client };
  keepState(actor, await againOnRpcFailure(stack, () => scanBag(client, { bag })));
  return actor;
};

export const registerBundle = async (stack: Stack, actor: Actor): Promise<void> => {
  const plan = await againOnRpcFailure(stack, () =>
    prepareRegisterBundle(actor.client, { bag: actor.bag }),
  );
  const { transactionHash } = await submitRegisterBundle(actor.client, plan);
  stack.record(`${actor.name}: register the Key bundle`, transactionHash);
};

export const registerApp = async (stack: Stack, name: string, feeBps: number): Promise<App> => {
  const holder = await newWallet(stack, 0n);
  const seed = createBagSeed();
  const feeRecipient = (await newWallet(stack, 0n)).address;
  const client = ghostClient(stack, { wallet: holder });
  const plan = await againOnRpcFailure(stack, () =>
    prepareRegisterApp(client, {
      appKey: deriveAppKey(seed, 0),
      account: holder.address,
      name,
      feeRecipient,
      feeBps,
    }),
  );
  await stack.acceptSignature({
    publicKey: plan.publicKey,
    signature: plan.signature,
    message: plan.digest,
  });
  const { appId, transactionHash } = await submitRegisterApp(client, plan);
  stack.record(`register ${name} (App ${appId}, fee ${feeBps} bps)`, transactionHash);
  return { appId, feeBps, feeRecipient, seed, holder };
};

export const shieldStatus = async (actor: Actor, shieldId: bigint): Promise<ShieldStatus> =>
  (await getShieldStatus(actor.client, { shieldId })).status;

export type Shielded = {
  readonly plan: ShieldPlan;
  readonly receipt: SubmitShieldReturnType;
};

export const shieldOnly = async (stack: Stack, actor: Actor, amount: bigint): Promise<Shielded> => {
  const plan = await againOnRpcFailure(stack, () =>
    prepareShield(actor.client, {
      bag: actor.bag,
      state: stateOf(actor),
      token: stack.token,
      amount,
    }),
  );
  const receipt = await submitShield(actor.client, plan);
  if (receipt.approvalTransactionHash !== undefined) {
    stack.record(`${actor.name}: approve the Pool for a shield`, receipt.approvalTransactionHash);
  }
  stack.record(
    `${actor.name}: shield ${amount} (shield ${receipt.shieldId})`,
    receipt.transactionHash,
  );
  return { plan, receipt };
};

export const waitForStatus = (
  stack: Stack,
  actor: Actor,
  shieldId: bigint,
  status: ShieldStatus,
): Promise<void> =>
  waitFor(stack, `shield ${shieldId} is ${status}`, async () => {
    return (await shieldStatus(actor, shieldId)) === status;
  });

export const shieldToNote = async (
  stack: Stack,
  actor: Actor,
  amount: bigint,
): Promise<Shielded> => {
  const shielded = await shieldOnly(stack, actor, amount);
  await waitForStatus(stack, actor, shielded.receipt.shieldId, "committed");
  return shielded;
};

export const scanUntilBalance = async (
  stack: Stack,
  actor: Actor,
  expected: bigint,
): Promise<bigint> => {
  await waitFor(stack, `${actor.name} has a balance of ${expected}`, async () => {
    const state = await rescan(actor);
    return bagBalance(state, stack.token) === expected;
  });
  return bagBalance(stateOf(actor), stack.token);
};

export const rescan = async (actor: Actor): Promise<BagState> => {
  const state = await scanBag(actor.client, { bag: actor.bag, state: stateOf(actor) });
  keepState(actor, state);
  return state;
};

export const scanUntilNoteOf = async (
  stack: Stack,
  actor: Actor,
  transactionHash: string,
): Promise<bigint> => {
  await waitFor(stack, `${actor.name} finds the note of ${transactionHash}`, async () => {
    const state = await rescan(actor);
    return state.notes.some((note) => note.transactionHash === transactionHash);
  });
  return bagBalance(stateOf(actor), stack.token);
};
