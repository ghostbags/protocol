import { Result } from "better-result";
import { hexToBytes, isAddress, isHex } from "viem";
import {
  adminActionCode,
  adminActionData,
  parseAdminActionArgs,
  signAdminAction,
} from "../src/index.ts";

const NETWORKS = {
  testnet: { chainId: 1952n, envPrefix: "TESTNET" },
  mainnet: { chainId: 196n, envPrefix: "MAINNET" },
} as const;

const USAGE =
  "Usage: node scripts/admin-sign.ts <testnet|mainnet> <GhostAdmin address> <nonce> <action> [parameters]";

const isNetwork = (name: string | undefined): name is keyof typeof NETWORKS =>
  name === "testnet" || name === "mainnet";

const [network, admin, nonce, ...words] = process.argv.slice(2);

const fail = (message: string, code: number): void => {
  console.error(message);
  process.exitCode = code;
};

if (!isNetwork(network) || admin === undefined || !isAddress(admin, { strict: true })) {
  fail(USAGE, 2);
} else if (nonce === undefined || !/^(?:0|[1-9][0-9]*)$/.test(nonce)) {
  fail(`The nonce must be a whole number. ${USAGE}`, 2);
} else {
  const { chainId, envPrefix } = NETWORKS[network];
  const name = `${envPrefix}_ADMIN_SLHDSA_KEY`;
  const seed = process.env[name] ?? "";
  if (!isHex(seed, { strict: true }) || seed.length <= 2) {
    fail(`${name} must be set to the 0x-prefixed hex seed of the Admin key.`, 1);
  } else {
    const signed = Result.gen(function* () {
      const action = yield* parseAdminActionArgs(words);
      const data = yield* adminActionData(action);
      const signature = yield* signAdminAction(hexToBytes(seed), {
        chainId,
        admin,
        nonce: BigInt(nonce),
        action,
      });
      return Result.ok({
        action: action.kind,
        code: adminActionCode(action),
        data,
        nonce,
        digest: signature.digest,
        signature: signature.signature,
      });
    });
    signed.match({
      ok: (output) => console.log(JSON.stringify(output, null, 2)),
      err: (error) => fail(error.message, 1),
    });
  }
}
