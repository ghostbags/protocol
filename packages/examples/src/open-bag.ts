import {
  bagSeedToMnemonic,
  createBagSeed,
  createGhostClient,
  isGhostBagsError,
  loadBagSeed,
  openBag,
  saveBagSeed,
} from "@ghostbags/sdk";
import { prepareRegisterBundle, submitRegisterBundle } from "@ghostbags/sdk/actions";
import { example } from "./config.ts";

const client = createGhostClient({ chain: example.chain, transport: example.wallet() });
const password = example.setting("GHOSTBAGS_BAG_PASSWORD");
const storage = example.seedFile();
await example.loadCryptoInNode();

let seed: Uint8Array;
try {
  seed = await loadBagSeed({ storage, password });
  console.log("Opened the Bag of the seed file.");
} catch (error) {
  if (!isGhostBagsError(error) || error._tag !== "BagSeedNotFoundError") {
    example.fail(error);
  }
  seed = createBagSeed();
  await saveBagSeed({ storage, seed, password });
  console.log(
    `New Bag. Write down its 24 words and keep them offline:\n${bagSeedToMnemonic(seed)}`,
  );
}

const bag = openBag(seed);
console.log(`Ghost address: ${bag.ghostAddress}`);

try {
  const plan = await prepareRegisterBundle(client, { bag });
  const { transactionHash } = await submitRegisterBundle(client, plan);
  console.log(
    `Key bundle registered, so other Bags can pay this Bag: ${example.explorer(transactionHash)}`,
  );
} catch (error) {
  if (isGhostBagsError(error) && error._tag === "BundleAlreadyRegisteredError") {
    console.log(`The key bundle is already registered (block ${error.blockNumber}).`);
  } else {
    example.fail(error);
  }
}
