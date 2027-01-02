import { Result } from "better-result";
import { isAddress } from "viem";
import {
  adminActionCode,
  adminActionData,
  parseAdminActionArgs,
  signAdminAction,
} from "../src/index.ts";
import { isNetwork, NETWORKS, readSeed } from "./networks.ts";

const USAGE =
  "Usage: node scripts/admin-sign.ts <testnet|mainnet> <GhostAdmin address> <nonce> <action> [parameters]";

const main = (argv: ReadonlyArray<string>): number => {
  const [network, admin, nonce, ...words] = argv;
  if (!isNetwork(network) || admin === undefined || !isAddress(admin, { strict: true })) {
    console.error(USAGE);
    return 2;
  }
  if (nonce === undefined || !/^(?:0|[1-9][0-9]*)$/.test(nonce)) {
    console.error(`The nonce must be a whole number. ${USAGE}`);
    return 2;
  }
  const { chainId, envPrefix } = NETWORKS[network];
  return Result.gen(function* () {
    const seed = yield* readSeed(`${envPrefix}_ADMIN_SLHDSA_KEY`);
    const action = yield* parseAdminActionArgs(words);
    const data = yield* adminActionData(action);
    const signature = yield* signAdminAction(seed, {
      chainId: BigInt(chainId),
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
  }).match({
    ok: (output) => {
      console.log(JSON.stringify(output, null, 2));
      return 0;
    },
    err: (error) => {
      console.error(error.message);
      return 1;
    },
  });
};

process.exitCode = main(process.argv.slice(2));
