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
  console.log(
    `Unshield ${plan.amount}: Protocol fee ${plan.protocolFee}, App fee ${plan.appFee}, Network fee ${plan.networkFee}`,
  );
  const done = await submitUnshield(client, plan);
  console.log(`${done.recipient} got ${done.netAmount}: ${example.explorer(done.transactionHash)}`);
  const balance = await example.waitForBalance(client, bag, plan.state, -plan.total);
  console.log(`Bag balance: ${balance}`);
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "NoteTooSmallError") {
    example.stop(`No Note holds ${error.amount} and the Network fee. Merge Notes first.`);
  }
  example.fail(error);
}
