import { createGhostClient, isGhostBagsError } from "@ghostbags/sdk";
import { prepareUnshield, scanBag, submitUnshield } from "@ghostbags/sdk/actions";
import { example } from "./config.ts";

const client = createGhostClient({
  chain: example.chain,
  appId: example.appId,
  transport: example.rpc,
  ...example.network(),
});
const to = process.argv[2] ?? example.stop("Give the address to pay: unshield.ts <0x…> [amount]");
const recipient = example.address("The recipient", to);
const amount = BigInt(process.argv[3] ?? "100000");
const bag = await example.loadExampleBag();

try {
  const state = await scanBag(client, { bag });
  const plan = await prepareUnshield(client, {
    bag,
    state,
    token: example.token,
    amount,
    recipient,
  });
  console.log(`Plan: ${plan.status}, ${plan.merges.length} Merges, Merge fees ${plan.mergeFees}`);
  const fees = plan.networkFee + plan.mergeFees + plan.protocolFee + plan.appFee;
  console.log(
    `Unshield ${plan.amount}: Protocol fee ${plan.protocolFee}, App fee ${plan.appFee}, Network fee ${plan.networkFee}`,
  );
  console.log(
    `All fees ${fees}, total from the Bag ${plan.total}, recipient gets ${plan.netAmount}`,
  );
  const done = await submitUnshield(client, {
    ...plan,
    onStep: ({ step, steps, action }) => console.log(`Step ${step + 1} of ${steps}: ${action}`),
  });
  done.merges.forEach((merge) => console.log(`Merge: ${example.explorer(merge.transactionHash)}`));
  console.log(`${done.recipient} got ${done.netAmount}: ${example.explorer(done.transactionHash)}`);
  const balance = await example.waitForBalance(client, bag, plan.state, -plan.total);
  console.log(`Bag balance: ${balance}`);
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "InsufficientBalanceError") {
    example.stop(`The Bag has ${error.available}, and the unshield needs ${error.required}.`);
  }
  example.fail(error);
}
