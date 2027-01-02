import { setTimeout as sleep } from "node:timers/promises";
import { createGhostClient, formatAmount, isGhostBagsError, parseAmount } from "@ghostbags/sdk";
import {
  getShieldStatus,
  prepareRefund,
  prepareShield,
  scanBag,
  submitRefund,
  submitShield,
} from "@ghostbags/sdk/actions";
import type { ShieldStatus } from "@ghostbags/sdk/actions";
import { example } from "./config.ts";

const client = createGhostClient({
  chain: example.chain,
  appId: example.appId,
  transport: example.wallet(),
  indexer: example.indexer(),
});
const bag = await example.loadExampleBag();
const amount = parseAmount(process.argv[2] ?? "0.1");
try {
  const state = await scanBag(client, { bag });
  const plan = await prepareShield(client, { bag, state, token: example.token, amount });
  console.log(`Shield ${formatAmount(amount)}, Protocol fee ${formatAmount(plan.protocolFee)}`);
  console.log(`App fee ${formatAmount(plan.appFee)}, net ${formatAmount(plan.netAmount)}`);
  const { shieldId, transactionHash } = await submitShield(client, plan);
  console.log(`Shield ${shieldId} is in the queue: ${example.explorer(transactionHash)}`);
  let status: ShieldStatus = "waiting";
  while (status === "waiting" || status === "approved") {
    await sleep(5000);
    ({ status } = await getShieldStatus(client, { shieldId }));
    console.log(`Shield status: ${status}`);
  }
  if (status === "committed") {
    const balance = await example.waitForBalance(client, bag, state, plan.netAmount);
    console.log(`The Note is in the Bag. Bag balance: ${formatAmount(balance)}`);
  } else if (status === "rejected") {
    const refund = await submitRefund(client, await prepareRefund(client, { shieldId }));
    console.log(
      `Refund ${formatAmount(refund.amount)}: ${example.explorer(refund.transactionHash)}`,
    );
  }
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "ShieldRejectedError") {
    example.stop(`The Pool refuses the Shield: ${error.reason}`);
  }
  example.fail(error);
}
