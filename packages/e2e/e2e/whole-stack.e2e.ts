import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { decodeViewKey } from "@ghostbags/crypto";
import {
  bagBalance,
  createBagSeed,
  deriveAppKey,
  exportViewKey,
  isGhostBagsError,
  openBag,
} from "@ghostbags/sdk";
import type { Bag, GhostBagsError, ViewState } from "@ghostbags/sdk";
import {
  getApp,
  getAppEarnings,
  prepareAppChange,
  prepareRefund,
  prepareSend,
  prepareShield,
  prepareUnshield,
  scanBag,
  scanViewKey,
  submitAppChange,
  submitRefund,
  submitSend,
  submitUnshield,
} from "@ghostbags/sdk/actions";
import { getAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { chainReader, tokenBalance } from "../src/chain.ts";
import type { Stack } from "../src/stack.ts";
import { ghostClient, RUN_FOLDER, startStack } from "../src/start-stack.ts";
import type { Actor, App } from "./steps.ts";
import {
  keepState,
  againOnRpcFailure,
  balanceOf,
  newActor,
  readAgain,
  readUntil,
  rescan,
  registerApp,
  registerBundle,
  scanUntilBalance,
  scanUntilNoteOf,
  shieldOnly,
  shieldToNote,
  stateOf,
  waitForStatus,
} from "./steps.ts";

const NETWORK_FEE = 2000n;
const PROTOCOL_FEE_BPS = 10n;
const BPS = 10_000n;

type Run = {
  stack?: Stack;
  apps?: { readonly first: App | undefined; readonly second: App | undefined };
  alice?: Actor;
  bob?: Actor;
};

const run: Run = {};

const stack = (): Stack => run.stack ?? expect.fail("The stack did not start.");
const alice = (): Actor => run.alice ?? expect.fail("Alice has no Bag.");
const bob = (): Actor => run.bob ?? expect.fail("Bob has no Bag.");
const apps = () => run.apps ?? expect.fail("The Apps are not registered.");

const feeBpsOf = (app: App | undefined): bigint => BigInt(app?.feeBps ?? 0);

const netOfShield = (amount: bigint, app: App | undefined): bigint =>
  amount - (amount * PROTOCOL_FEE_BPS) / BPS - (amount * feeBpsOf(app)) / BPS;

const rejectionOf = <Value>(attempt: () => Promise<Value>): Promise<GhostBagsError> =>
  attempt().then(
    () => expect.fail("The action should reject."),
    (error: unknown) =>
      isGhostBagsError(error) ? error : expect.fail(`Not a Ghost Bags error: ${String(error)}`),
  );

const send = async (from: Actor, to: Actor, amount: bigint, client = from.client) => {
  await rescan(from);
  const plan = await againOnRpcFailure(stack(), () =>
    prepareSend(client, {
      bag: from.bag,
      state: stateOf(from),
      to: to.bag.ghostAddress,
      token: stack().token,
      amount,
    }),
  );
  keepState(from, plan.state);
  const landed = await submitSend(client, plan);
  stack().record(`${from.name} sends ${amount} to ${to.name}`, landed.transactionHash);
  const fromBalance = await scanUntilNoteOf(stack(), from, landed.transactionHash);
  const toBalance = await scanUntilNoteOf(stack(), to, landed.transactionHash);
  return { plan, landed, balances: [fromBalance, toBalance] };
};

const receivedNotes = (state: ViewState) =>
  state.notes
    .filter((note) => note.direction === "received")
    .map(({ leafIndex, value, spent }) => ({ leafIndex, value, spent }));

const blockTime = async (blockNumber: bigint): Promise<bigint> =>
  (
    await readAgain(stack(), `read block ${blockNumber}`, () =>
      chainReader(stack().rpcUrl).getBlock({ blockNumber }),
    )
  ).timestamp;

type RefundAttempt =
  | { readonly status: "refunded"; readonly transactionHash: `0x${string}` }
  | { readonly status: "refused"; readonly reason: string };

const REFUSAL_REASONS: Readonly<Record<string, string>> = {
  RefundNotAvailableError: "RefundNotAvailable",
  ShieldNotFoundError: "UnknownShield",
};

const refusalOf = (error: unknown): RefundAttempt | undefined => {
  if (isGhostBagsError(error) && error._tag === "RefundRejectedError") {
    return { status: "refused", reason: error.reason };
  }
  const reason = isGhostBagsError(error) ? REFUSAL_REASONS[error._tag] : undefined;
  return reason === undefined ? undefined : { status: "refused", reason };
};

const tryRefund = (depositor: Actor, shieldId: bigint): Promise<RefundAttempt> =>
  prepareRefund(depositor.client, { shieldId, account: depositor.wallet.address })
    .then((plan) => submitRefund(depositor.client, plan))
    .then(
      ({ transactionHash }): RefundAttempt => ({ status: "refunded", transactionHash }),
      (error: unknown) => refusalOf(error) ?? Promise.reject(error),
    );

const refundWhen = (
  depositor: Actor,
  shieldId: bigint,
  done: (attempt: RefundAttempt) => boolean,
): Promise<RefundAttempt> =>
  readAgain(stack(), `refund shield ${shieldId}`, async () => {
    const attempt = await tryRefund(depositor, shieldId);
    return done(attempt) ? attempt : Promise.reject(new Error(JSON.stringify(attempt)));
  });

beforeAll(async () => {
  const started = await startStack(process.env);
  run.stack = started.isOk() ? started.value : expect.fail(started.error.message);
});

afterAll(async () => {
  const current = run.stack;
  if (current === undefined) {
    return;
  }
  await current.close();
  await mkdir(RUN_FOLDER, { recursive: true });
  await writeFile(
    join(RUN_FOLDER, `${current.network}-transactions.json`),
    `${JSON.stringify(current.transactions(), null, 2)}\n`,
  );
});

describe("the whole stack through the public SDK", () => {
  it("shields to a note for 2 Bags of 2 Apps, and each App earns its fee", async () => {
    const current = stack();
    run.apps = current.canRegisterApps
      ? {
          first: await registerApp(current, "End-to-end App 1", 10),
          second: await registerApp(current, "End-to-end App 2", 20),
        }
      : { first: undefined, second: undefined };
    const { first, second } = apps();
    run.alice = await newActor(current, "Alice", 3_000_000n, first);
    run.bob = await newActor(current, "Bob", 3_000_000n, second);
    await registerBundle(current, alice());
    await registerBundle(current, bob());

    const shieldA = await shieldToNote(current, alice(), 1_000_000n);
    const shieldB = await shieldToNote(current, bob(), 1_000_000n);

    expect(shieldA.plan).toMatchObject({
      protocolFee: 1000n,
      netAmount: netOfShield(1_000_000n, first),
    });
    expect(shieldB.plan).toMatchObject({
      protocolFee: 1000n,
      netAmount: netOfShield(1_000_000n, second),
    });
    expect(await scanUntilBalance(current, alice(), netOfShield(1_000_000n, first))).toBe(
      first === undefined ? 999_000n : 998_000n,
    );
    expect(await scanUntilBalance(current, bob(), netOfShield(1_000_000n, second))).toBe(
      second === undefined ? 999_000n : 997_000n,
    );
    if (first !== undefined && second !== undefined) {
      const earned = await Promise.all(
        [first, second].map(async (app) => ({
          earnings: (
            await readUntil(
              current,
              `the earnings of App ${app.appId}`,
              () => getAppEarnings(alice().client, { appId: app.appId }),
              ({ earnings }) => earnings.length > 0,
            )
          ).earnings,
          recipient: await balanceOf(current, app.feeRecipient, BigInt(app.feeBps) * 100n),
        })),
      );
      expect(earned).toStrictEqual([
        { earnings: [{ token: getAddress(current.token), amount: 1000n }], recipient: 1000n },
        { earnings: [{ token: getAddress(current.token), amount: 2000n }], recipient: 2000n },
      ]);
    }
  });

  it("sends from Alice to Bob and from Bob to Alice, and both Bags receive", async () => {
    const { first, second } = apps();
    const aliceStart = netOfShield(1_000_000n, first);
    const bobStart = netOfShield(1_000_000n, second);

    const toBob = await send(alice(), bob(), 300_000n);
    const toAlice = await send(bob(), alice(), 100_000n);
    const again = await send(alice(), bob(), 50_000n);

    expect(toBob.plan).toMatchObject({ fees: { network: NETWORK_FEE }, total: 302_000n });
    expect([toAlice.plan.total, again.plan.total]).toStrictEqual([102_000n, 52_000n]);
    expect([toBob, toAlice, again].map(({ plan }) => (plan.memos[0].length - 2) / 2)).toStrictEqual(
      [1317, 1317, 101],
    );
    expect([toBob, toAlice, again].map(({ balances }) => balances)).toStrictEqual([
      [aliceStart - 302_000n, bobStart + 300_000n],
      [bobStart + 300_000n - 102_000n, aliceStart - 302_000n + 100_000n],
      [aliceStart - 254_000n, bobStart + 248_000n],
    ]);
  });

  it("lands a send with verifier node 2 stopped, through the next node", async ({ skip }) => {
    const current = stack();
    const nodes = current.nodes;
    if (nodes === undefined) {
      return skip("this network has no local verifier nodes to stop");
    }
    const before = [alice(), bob()].map((actor) => bagBalance(stateOf(actor), current.token));
    await nodes.stop(1);
    const [first, second, third] = current.verifierUrls;
    const secondFirst = ghostClient(current, {
      wallet: alice().wallet,
      verifierUrls: [second, first, third],
    });

    const secondHealth = await fetch(`${second}/health`).then(
      () => "up",
      () => "down",
    );
    const landed = await send(alice(), bob(), 20_000n, secondFirst);
    const restarted = await nodes.start(1);

    expect(secondHealth).toBe("down");
    expect(restarted.isOk()).toBe(true);
    expect(landed.balances).toStrictEqual([
      (before[0] ?? 0n) - 22_000n,
      (before[1] ?? 0n) + 20_000n,
    ]);
  });

  it("unshields 600000 from notes that are each too small after 2 merges", async () => {
    const current = stack();
    const { first } = apps();
    const carol = await newActor(current, "Carol", 1_000_000n, first);
    for (const amount of [200_000n, 300_000n, 250_000n]) {
      await shieldToNote(current, carol, amount);
    }
    const shielded = [200_000n, 300_000n, 250_000n].reduce(
      (total, amount) => total + netOfShield(amount, first),
      0n,
    );
    await scanUntilBalance(current, carol, shielded);
    const recipient = privateKeyToAccount(generatePrivateKey()).address;

    const plan = await againOnRpcFailure(current, () =>
      prepareUnshield(carol.client, {
        bag: carol.bag,
        state: stateOf(carol),
        token: current.token,
        amount: 600_000n,
        recipient,
      }),
    );
    keepState(carol, plan.state);
    const steps: Array<string> = [];
    const landed = await submitUnshield(carol.client, {
      ...plan,
      onStep: ({ step, steps: count, action }) => {
        steps.push(`${step}/${count} ${action}`);
      },
    });
    landed.merges.forEach((merge, index) => {
      current.record(`Carol: merge ${index + 1} before the unshield`, merge.transactionHash);
    });
    current.record("Carol: unshield 600000 after 2 merges", landed.transactionHash);

    const netAmount = 600_000n - 600n - (600_000n * feeBpsOf(first)) / BPS;
    expect(plan).toMatchObject({ status: "merge-first", mergeFees: 2n * NETWORK_FEE, netAmount });
    expect(plan.merges).toHaveLength(2);
    expect(landed.merges).toHaveLength(2);
    expect(steps).toStrictEqual(["0/3 merge", "1/3 merge", "2/3 unshield"]);
    expect(await balanceOf(current, recipient, netAmount)).toBe(netAmount);
    expect(await scanUntilNoteOf(current, carol, landed.transactionHash)).toBe(shielded - 606_000n);
  });

  it("lets a View key list the notes known at export, and not the notes of a new channel after it", async () => {
    const current = stack();
    const auditor = ghostClient(current);
    const exported = await rescan(alice());
    const viewKey = exportViewKey(alice().bag, exported);

    const view = await againOnRpcFailure(current, () => scanViewKey(auditor, { viewKey }));
    const dave = await newActor(current, "Dave", 1_000_000n, undefined);
    await registerBundle(current, dave);
    await shieldToNote(current, dave, 200_000n);
    await scanUntilBalance(current, dave, 199_800n);
    const aliceBefore = bagBalance(exported, current.token);
    const fromDave = await send(dave, alice(), 30_000n);
    const shieldAfter = await shieldToNote(current, alice(), 200_000n);
    const aliceAfter = aliceBefore + 30_000n + shieldAfter.plan.netAmount;
    await scanUntilBalance(current, alice(), aliceAfter);
    const later = await againOnRpcFailure(current, () =>
      scanViewKey(auditor, { viewKey, state: view }),
    );

    const known = exported.notes.map(({ leafIndex, value, spent }) => ({
      leafIndex,
      value,
      spent: spent ? "spent" : "unspent",
    }));
    expect(receivedNotes(view)).toStrictEqual(known);
    expect(
      view.notes
        .filter((note) => note.direction === "sent")
        .map((note) => ({ value: note.value, spent: note.spent })),
    ).toStrictEqual(
      (current.nodes === undefined ? [300_000n, 50_000n] : [300_000n, 50_000n, 20_000n]).map(
        (value) => ({ value, spent: "unknown" }),
      ),
    );
    const newNotes = stateOf(alice()).notes.filter(
      (note) => !exported.notes.some((old) => old.commitment === note.commitment),
    );
    const daveNote = newNotes.find(
      (note) => note.transactionHash === fromDave.landed.transactionHash,
    );
    const shieldNote = newNotes.find((note) => note.value === shieldAfter.plan.netAmount);
    expect(daveNote?.channel).not.toBe("self");
    expect(shieldNote?.channel).toBe("self");
    expect(later.notes.some((note) => note.commitment === daveNote?.commitment)).toBe(false);
    expect(later.notes.find((note) => note.commitment === shieldNote?.commitment)).toMatchObject({
      direction: "received",
      spent: "unknown",
    });
  });

  it("does not let a Bag made from the View key spend", async () => {
    const current = stack();
    const real = alice().bag;
    const decoded = decodeViewKey(exportViewKey(real, stateOf(alice()))).unwrap();
    const fromViewKey: Bag = {
      account: 0,
      seed: new Uint8Array(32),
      spendingKey: decoded.owner,
      owner: decoded.owner,
      selfChannel: decoded.selfChannel,
      keyBundle: real.keyBundle,
      ghostAddress: real.ghostAddress,
    };

    const errors = await Promise.all([
      rejectionOf(() =>
        prepareSend(alice().client, {
          bag: fromViewKey,
          state: stateOf(alice()),
          to: bob().bag.ghostAddress,
          token: current.token,
          amount: 10_000n,
        }),
      ),
      rejectionOf(() =>
        prepareUnshield(alice().client, {
          bag: fromViewKey,
          state: stateOf(alice()),
          token: current.token,
          amount: 10_000n,
          recipient: alice().wallet.address,
        }),
      ),
    ]);

    expect(errors.map((error) => error._tag)).toStrictEqual([
      "NoSpendingKeyError",
      "NoSpendingKeyError",
    ]);
  });

  it("refunds a Shield at once after a Reject", async ({ skip }) => {
    const current = stack();
    const listed = current.listedWallet;
    if (listed === undefined) {
      return skip("this network has no wallet with a listed address for the Screener");
    }
    const lena = {
      name: "Lena",
      bag: openBag(createBagSeed()),
      wallet: listed,
      client: ghostClient(current, { wallet: listed }),
    };
    keepState(lena, await scanBag(lena.client, { bag: lena.bag }));
    const before = await readAgain(current, "the balance of Lena", () =>
      tokenBalance(current.rpcUrl, current.token, listed.address),
    );

    const { receipt } = await shieldOnly(current, lena, 200_000n);
    await waitForStatus(current, lena, receipt.shieldId, "rejected");
    const refunded = await refundWhen(
      lena,
      receipt.shieldId,
      ({ status }) => status === "refunded",
    );
    if (refunded.status === "refunded") {
      current.record("Lena: refund after a Reject", refunded.transactionHash);
    }

    expect(refunded.status).toBe("refunded");
    await waitForStatus(current, lena, receipt.shieldId, "refunded");
    expect(await balanceOf(current, listed.address, before)).toBe(before);
  });

  it("refunds a Shield that waits for the refund delay, and not before", async ({ skip }) => {
    const current = stack();
    const screener = current.screener;
    if (screener === undefined || current.refundDelay > current.maxWaitSeconds) {
      return skip("the Screener cannot be stopped, or the refund delay is too long to wait");
    }
    const rita = await newActor(current, "Rita", 200_000n, undefined);
    await screener.stop();

    const { receipt } = await shieldOnly(current, rita, 200_000n);
    const early = await refundWhen(
      rita,
      receipt.shieldId,
      (attempt) => attempt.status === "refunded" || attempt.reason !== "UnknownShield",
    );
    const queuedAt = await blockTime(receipt.blockNumber);
    const waited = await current.waitUntil(queuedAt + BigInt(current.refundDelay));
    const late = await refundWhen(rita, receipt.shieldId, ({ status }) => status === "refunded");
    const restarted = await screener.start();
    if (late.status === "refunded") {
      current.record("Rita: refund after the refund delay", late.transactionHash);
    }

    expect(early).toStrictEqual({
      status: "refused",
      reason: "RefundNotAvailable",
    });
    expect(waited.isOk()).toBe(true);
    expect(late.status).toBe("refunded");
    expect(restarted.isOk()).toBe(true);
    await waitForStatus(current, rita, receipt.shieldId, "refunded");
    expect(await balanceOf(current, rita.wallet.address, 200_000n)).toBe(200_000n);
  });

  it("keeps the old App fee for 24 hours after an increase", async ({ skip }) => {
    const current = stack();
    const { first } = apps();
    if (first === undefined) {
      return skip("this network registers no App");
    }
    const holder = ghostClient(current, { wallet: first.holder });
    const plan = await againOnRpcFailure(current, () =>
      prepareAppChange(holder, {
        appKey: deriveAppKey(first.seed, 0),
        appId: first.appId,
        feeBps: 30,
      }),
    );
    await current.acceptSignature({
      publicKey: plan.publicKey,
      signature: plan.signature,
      message: plan.digest,
    });

    const changed = await submitAppChange(holder, plan);
    current.record(`increase the fee of App ${first.appId} to 30 bps`, changed.transactionHash);
    const shieldNow = await againOnRpcFailure(current, () =>
      prepareShield(alice().client, {
        bag: alice().bag,
        state: stateOf(alice()),
        token: current.token,
        amount: 1_000_000n,
      }),
    );

    const changedAt = await blockTime(changed.blockNumber);
    expect(plan.feeTiming).toBe("after24Hours");
    expect(changed.feeEffectiveAt).toBe(changedAt + 86_400n);
    expect(
      await readUntil(
        current,
        "the pending fee increase",
        () => getApp(holder, { appId: first.appId }),
        ({ pendingFeeIncrease }) => pendingFeeIncrease !== undefined,
      ),
    ).toMatchObject({
      feeBps: 10,
      pendingFeeIncrease: { feeBps: 30, effectiveAt: changedAt + 86_400n },
    });
    expect(shieldNow).toMatchObject({ appFeeBps: 10, appFee: 1000n });
    if (current.maxWaitSeconds < 86_400) {
      return;
    }
    expect((await current.waitUntil(changed.feeEffectiveAt)).isOk()).toBe(true);
    const shieldLater = await prepareShield(alice().client, {
      bag: alice().bag,
      state: stateOf(alice()),
      token: current.token,
      amount: 1_000_000n,
    });
    expect(await getApp(holder, { appId: first.appId })).toMatchObject({
      feeBps: 30,
      pendingFeeIncrease: undefined,
    });
    expect(shieldLater).toMatchObject({ appFeeBps: 30, appFee: 3000n });
  });
});
