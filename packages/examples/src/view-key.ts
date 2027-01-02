import { createGhostClient, exportViewKey, formatAmount } from "@ghostbags/sdk";
import { scanBag, scanViewKey } from "@ghostbags/sdk/actions";
import { example } from "./config.ts";

const client = createGhostClient({
  chain: example.chain,
  transport: example.rpc,
  indexer: example.indexer(),
});
const bag = await example.loadExampleBag();

try {
  const state = await scanBag(client, { bag });
  const viewKey = exportViewKey(bag, state);
  console.log(`View key (keep it secret, it shows every Note): ${viewKey.slice(0, 16)}…`);

  const auditor = createGhostClient({
    chain: example.chain,
    transport: example.rpc,
    indexer: example.indexer(),
  });
  const view = await scanViewKey(auditor, { viewKey });
  for (const note of view.notes) {
    const to = note.direction === "sent" ? ` to ${note.receiver}` : "";
    const line = `${note.direction}${to}: ${formatAmount(note.value)}, spent ${note.spent}`;
    console.log(`Leaf ${note.leafIndex}, ${line}, ${example.explorer(note.transactionHash)}`);
  }
  console.log(`${view.notes.length} Notes. A View key cannot spend or sign.`);
} catch (error) {
  example.fail(error);
}
