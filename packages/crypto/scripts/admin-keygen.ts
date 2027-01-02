import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { bytesToHex } from "viem";
import { ADMIN_SEED_LENGTH, adminPublicKey } from "../src/index.ts";

const NETWORKS = {
  testnet: { chainId: 1952, envPrefix: "TESTNET" },
  mainnet: { chainId: 196, envPrefix: "MAINNET" },
} as const;

const CONFIG_DIR = new URL("../../../contracts/config/admin/", import.meta.url);

const isNetwork = (name: string | undefined): name is keyof typeof NETWORKS =>
  name === "testnet" || name === "mainnet";

const currentText = (file: string): string => (existsSync(file) ? readFileSync(file, "utf8") : "");

const hasVariable = (text: string, name: string): boolean =>
  text.split("\n").some((line) => line.startsWith(`${name}=`));

const network = process.argv[2];
const secretFile = process.argv[3];

if (isNetwork(network) && secretFile !== undefined) {
  const { chainId, envPrefix } = NETWORKS[network];
  const name = `${envPrefix}_ADMIN_SLHDSA_KEY`;
  const text = currentText(secretFile);
  if (hasVariable(text, name)) {
    console.error(`${secretFile} already has ${name}. Use a new file to make a new key.`);
    process.exitCode = 1;
  } else {
    const seed = crypto.getRandomValues(new Uint8Array(ADMIN_SEED_LENGTH));
    adminPublicKey(seed).match({
      ok: (publicKey) => {
        const separator = text === "" || text.endsWith("\n") ? "" : "\n";
        appendFileSync(secretFile, `${separator}${name}=${bytesToHex(seed)}\n`, { mode: 0o600 });
        chmodSync(secretFile, 0o600);
        mkdirSync(CONFIG_DIR, { recursive: true });
        writeFileSync(
          new URL(`${chainId}.json`, CONFIG_DIR),
          `${JSON.stringify({ chainId, publicKey }, null, 2)}\n`,
        );
        console.log(`Admin public key ${publicKey}`);
        console.log(`Wrote contracts/config/admin/${chainId}.json and ${name} to the secret file`);
      },
      err: (error) => {
        console.error(error.message);
        process.exitCode = 1;
      },
    });
  }
} else {
  console.error("Usage: node scripts/admin-keygen.ts <testnet|mainnet> <secret file>");
  process.exitCode = 2;
}
