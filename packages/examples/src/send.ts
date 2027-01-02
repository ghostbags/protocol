import { createGhostClient, formatAmount, isGhostBagsError, parseAmount } from "@ghostbags/sdk";
import { prepareSend, scanBag, submitSend } from "@ghostbags/sdk/actions";
import { example } from "./config.ts";

const client = createGhostClient({
  chain: example.chain,
  transport: example.rpc,
  ...example.network(),
});
const to =
  process.argv[2] ?? example.stop("Give the Ghost address to pay: send.ts <gb1…> [amount]");
const amount = parseAmount(process.argv[3] ?? "0.1");
const bag = await example.loadExampleBag();

try {
  const state = await scanBag(client, { bag });
  const plan = await prepareSend(client, { bag, state, to, token: example.token, amount });
  const { network, merges } = plan.fees;
  console.log(
    `Plan: ${plan.status}, ${plan.merges.length} Merges, Merge fees ${formatAmount(merges)}`,
  );
  console.log(`Send ${formatAmount(amount)}, Network fee ${formatAmount(network)}`);
  console.log(
    `Total from the Bag: ${formatAmount(plan.total)}, change ${formatAmount(plan.change)}`,
  );
  const sent = await submitSend(client, {
    ...plan,
    onStep: ({ step, steps, action }) => console.log(`Step ${step + 1} of ${steps}: ${action}`),
    onStatus: ({ status }) => console.log(`Status: ${status}`),
  });
  sent.merges.forEach((merge) => console.log(`Merge: ${example.explorer(merge.transactionHash)}`));
  console.log(`Private send landed: ${example.explorer(sent.transactionHash)}`);
  const balance = await example.waitForBalance(client, bag, plan.state, -plan.total);
  console.log(`Bag balance: ${formatAmount(balance)}`);
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "InsufficientBalanceError") {
    const [has, needs] = [formatAmount(error.available), formatAmount(error.required)];
    example.stop(`The Bag has ${has}, and the send needs ${needs}.`);
  }
  example.fail(error);
}
