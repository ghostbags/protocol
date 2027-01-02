import { setTimeout as sleep } from "node:timers/promises";
import { createGhostClient, isGhostBagsError } from "@ghostbags/sdk";
import { getShieldStatus, prepareShield, scanBag, submitShield } from "@ghostbags/sdk/actions";
import { example } from "./config.ts";

const client = createGhostClient({
  chain: example.chain,
  appId: example.appId,
  transport: example.wallet(),
  indexer: example.indexer(),
});
const bag = await example.loadExampleBag();
const amount = BigInt(process.argv[2] ?? "100000");

try {
  const state = await scanBag(client, { bag });
  const plan = await prepareShield(client, { bag, state, token: example.token, amount });
  console.log(`Shield ${plan.amount}: Protocol fee ${plan.protocolFee}, App fee ${plan.appFee}`);
  const shield = await submitShield(client, plan);
  if (shield.approvalTransactionHash !== undefined) {
    console.log(`Token approval: ${example.explorer(shield.approvalTransactionHash)}`);
  }
  console.log(
    `Shield ${shield.shieldId} is in the queue: ${example.explorer(shield.transactionHash)}`,
  );

  let status = "waiting";
  while (status === "waiting" || status === "approved") {
    await sleep(5000);
    ({ status } = await getShieldStatus(client, { shieldId: shield.shieldId }));
    console.log(`Shield status: ${status}`);
  }
  if (status === "committed") {
    const balance = await example.waitForBalance(client, bag, state, plan.netAmount);
    console.log(`The Note of ${plan.netAmount} is in the Bag. Bag balance: ${balance}`);
  }
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "ShieldRejectedError") {
    example.stop(`The Pool refuses the Shield: ${error.reason}`);
  }
  example.fail(error);
}
