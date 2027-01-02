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
  console.log(`Send ${plan.amount} + Network fee ${plan.fees.network}, change ${plan.change}`);
  const sent = await submitSend(client, {
    ...plan,
    onStatus: ({ status }) => console.log(`Status: ${status}`),
  });
  console.log(`Private send landed: ${example.explorer(sent.transactionHash)}`);
  const balance = await example.waitForBalance(client, bag, plan.state, -plan.total);
  console.log(`Bag balance: ${balance}`);
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "InsufficientBalanceError") {
    example.stop(`The Bag has ${error.available}, and the send needs ${error.required}.`);
  }
  example.fail(error);
}
