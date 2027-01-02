import { createGhostClient, isGhostBagsError } from "@ghostbags/sdk";
import { prepareSend, scanBag, submitSend } from "@ghostbags/sdk/actions";
import { example } from "./config.ts";

const client = createGhostClient({
  chain: example.chain,
  transport: example.rpc,
  ...example.network(),
});
const to =
  process.argv[2] ?? example.stop("Give the Ghost address to pay: send.ts <gb1…> [amount]");
const amount = BigInt(process.argv[3] ?? "100000");
const bag = await example.loadExampleBag();

try {
  const state = await scanBag(client, { bag });
  const plan = await prepareSend(client, { bag, state, to, token: example.token, amount });
  const fees = plan.fees.network + plan.fees.merges;
  console.log(`Plan: ${plan.status}, ${plan.merges.length} Merges, Merge fees ${plan.fees.merges}`);
  console.log(`Send ${plan.amount}, Network fee ${plan.fees.network}, all fees ${fees}`);
  console.log(`Total from the Bag: ${plan.total}, change ${plan.change}`);
  const sent = await submitSend(client, {
    ...plan,
    onStep: ({ step, steps, action }) => console.log(`Step ${step + 1} of ${steps}: ${action}`),
    onStatus: ({ status }) => console.log(`Status: ${status}`),
  });
  sent.merges.forEach((merge) => console.log(`Merge: ${example.explorer(merge.transactionHash)}`));
  console.log(`Private send landed: ${example.explorer(sent.transactionHash)}`);
  const balance = await example.waitForBalance(client, bag, plan.state, -plan.total);
  console.log(`Bag balance: ${balance}`);
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "InsufficientBalanceError") {
    example.stop(`The Bag has ${error.available}, and the send needs ${error.required}.`);
  }
  example.fail(error);
}
