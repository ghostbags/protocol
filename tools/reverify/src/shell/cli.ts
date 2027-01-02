import { parseArgs } from "node:util";
import { Result, TaggedError } from "better-result";
import { isAddress, isHash } from "viem";
import type { Hex } from "viem";
import { reverifyChain } from "./chain.ts";
import { proofCommand, rootsCommand, signaturesCommand } from "./commands.ts";
import type { CommandOutcome } from "./commands.ts";
import type { ProofSource } from "./proof-source.ts";

const USAGE = `Usage:
  node tools/reverify/src/shell/cli.ts proof <transaction hash> (--archive <url> | --proof-file <path>)
  node tools/reverify/src/shell/cli.ts signatures <transaction hash>
  node tools/reverify/src/shell/cli.ts roots <pool address> --from-block <n> [--to-block <n>] [--log-range <n>]

Every command reads the chain from --rpc <url> or the RPC_URL environment variable.
Exit code: 0 = agrees with the chain, 1 = does not agree, 2 = usage error, 3 = cannot check.`;

const EXIT_AGREES = 0;
const EXIT_DISAGREES = 1;
const EXIT_USAGE = 2;
const EXIT_CANNOT_CHECK = 3;

const DEFAULT_LOG_RANGE = 100n;

type Env = Readonly<Record<string, string | undefined>>;

class UsageError extends TaggedError("UsageError")<{ message: string }> {}

type Options = {
  readonly rpc?: string | undefined;
  readonly archive?: string | undefined;
  readonly "proof-file"?: string | undefined;
  readonly "from-block"?: string | undefined;
  readonly "to-block"?: string | undefined;
  readonly "log-range"?: string | undefined;
};

type Command =
  | {
      readonly name: "proof";
      readonly rpcUrl: string;
      readonly hash: Hex;
      readonly source: ProofSource;
    }
  | { readonly name: "signatures"; readonly rpcUrl: string; readonly hash: Hex }
  | {
      readonly name: "roots";
      readonly rpcUrl: string;
      readonly pool: Hex;
      readonly fromBlock: bigint;
      readonly toBlock: bigint | undefined;
      readonly logRange: bigint;
    };

const usage = (message: string): UsageError => new UsageError({ message });

const parse = (args: ReadonlyArray<string>) =>
  Result.try({
    try: () =>
      parseArgs({
        args: [...args],
        allowPositionals: true,
        options: {
          rpc: { type: "string" },
          archive: { type: "string" },
          "proof-file": { type: "string" },
          "from-block": { type: "string" },
          "to-block": { type: "string" },
          "log-range": { type: "string" },
        },
      }),
    catch: (cause) => usage(cause instanceof Error ? cause.message : String(cause)),
  });

const rpcOf = (options: Options, env: Env): Result<string, UsageError> => {
  const url = options.rpc ?? env["RPC_URL"];
  return url === undefined || url === ""
    ? Result.err(usage("Give the RPC URL with --rpc or RPC_URL."))
    : Result.ok(url);
};

const hashOf = (value: string | undefined): Result<Hex, UsageError> =>
  value !== undefined && isHash(value)
    ? Result.ok(value)
    : Result.err(usage("Give a transaction hash: 0x and then 64 hex digits."));

const blockOf = (name: string, value: string | undefined): Result<bigint, UsageError> =>
  value !== undefined && /^\d+$/.test(value)
    ? Result.ok(BigInt(value))
    : Result.err(usage(`Give --${name} as a block number.`));

const logRangeOf = (value: string | undefined): Result<bigint, UsageError> =>
  value === undefined
    ? Result.ok(DEFAULT_LOG_RANGE)
    : blockOf("log-range", value).andThen((range) =>
        range >= 1n
          ? Result.ok(range)
          : Result.err(usage("Give --log-range as a number of blocks, at least 1.")),
      );

const toBlockOf = (
  fromBlock: bigint,
  value: string | undefined,
): Result<bigint | undefined, UsageError> =>
  value === undefined
    ? Result.ok(undefined)
    : blockOf("to-block", value).andThen((toBlock) =>
        toBlock >= fromBlock
          ? Result.ok(toBlock)
          : Result.err(usage("Give a --to-block that is not before --from-block.")),
      );

const sourceOf = (options: Options): Result<ProofSource, UsageError> => {
  const archive = options.archive;
  const path = options["proof-file"];
  if (archive !== undefined && path === undefined) {
    return Result.ok({ kind: "archive", url: archive });
  }
  if (path !== undefined && archive === undefined) {
    return Result.ok({ kind: "file", path });
  }
  return Result.err(usage("Give exactly one of --archive <url> and --proof-file <path>."));
};

const commandOf = (args: ReadonlyArray<string>, env: Env): Result<Command, UsageError> =>
  Result.gen(function* () {
    const parsed = yield* parse(args);
    const options: Options = parsed.values;
    const [name = "", target] = parsed.positionals;
    switch (name) {
      case "proof":
        return Result.ok({
          name,
          rpcUrl: yield* rpcOf(options, env),
          hash: yield* hashOf(target),
          source: yield* sourceOf(options),
        });
      case "signatures":
        return Result.ok({ name, rpcUrl: yield* rpcOf(options, env), hash: yield* hashOf(target) });
      case "roots": {
        if (target === undefined || !isAddress(target, { strict: false })) {
          return Result.err(usage("Give the Pool address."));
        }
        const rpcUrl = yield* rpcOf(options, env);
        const fromBlock = yield* blockOf("from-block", options["from-block"]);
        return Result.ok({
          name,
          rpcUrl,
          pool: target,
          fromBlock,
          toBlock: yield* toBlockOf(fromBlock, options["to-block"]),
          logRange: yield* logRangeOf(options["log-range"]),
        });
      }
      default:
        return Result.err(usage(name === "" ? "Give a command." : `Unknown command ${name}.`));
    }
  });

const run = (command: Command) => {
  const chain = reverifyChain(command.rpcUrl);
  switch (command.name) {
    case "proof":
      return proofCommand(chain, command.hash, command.source);
    case "signatures":
      return signaturesCommand(chain, command.hash);
    case "roots":
      return rootsCommand(chain, command);
    default: {
      const unknown: never = command;
      return unknown;
    }
  }
};

const print = (outcome: CommandOutcome): number => {
  process.stdout.write(outcome.lines.map((line) => `${line}\n`).join(""));
  return outcome.agreesWithChain ? EXIT_AGREES : EXIT_DISAGREES;
};

const main = async (args: ReadonlyArray<string>, env: Env): Promise<number> => {
  const command = commandOf(args, env);
  if (command.isErr()) {
    process.stderr.write(`${command.error.message}\n\n${USAGE}\n`);
    return EXIT_USAGE;
  }
  return (await run(command.value)).match({
    ok: print,
    err: (error) => {
      process.stderr.write(`${error.message}\n`);
      return EXIT_CANNOT_CHECK;
    },
  });
};

process.exitCode = await main(process.argv.slice(2), process.env);
