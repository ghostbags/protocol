import { createGhostClient, formatAmount, isGhostBagsError, parseAmount } from "@ghostbags/sdk";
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
const amount = parseAmount(process.argv[3] ?? "0.1");
const bag = await example.loadExampleBag();

try {
  const state = await scanBag(client, { bag });
  const token = example.token;
  const plan = await prepareUnshield(client, { bag, state, token, amount, recipient });
  const fees = { Protocol: plan.protocolFee, App: plan.appFee, Network: plan.networkFee };
  console.log(`Plan: ${plan.status}, ${plan.merges.length} Merges`);
  for (const [name, fee] of Object.entries({ ...fees, Merge: plan.mergeFees })) {
    console.log(`${name} fee: ${formatAmount(fee)}`);
  }
  console.log(`Unshield ${formatAmount(amount)}, total from the Bag ${formatAmount(plan.total)}`);
  const done = await submitUnshield(client, {
    ...plan,
    onStep: ({ step, steps, action }) => console.log(`Step ${step + 1} of ${steps}: ${action}`),
  });
  done.merges.forEach((merge) => console.log(`Merge: ${example.explorer(merge.transactionHash)}`));
  const got = `${done.recipient} got ${formatAmount(done.netAmount)}`;
  console.log(`${got}: ${example.explorer(done.transactionHash)}`);
  const balance = await example.waitForBalance(client, bag, plan.state, -plan.total);
  console.log(`Bag balance: ${formatAmount(balance)}`);
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "InsufficientBalanceError") {
    const [has, needs] = [formatAmount(error.available), formatAmount(error.required)];
    example.stop(`The Bag has ${has}, and the unshield needs ${needs}.`);
  }
  example.fail(error);
}
