import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Result, TaggedError } from "better-result";
import { deploymentFiles } from "./deployments.ts";
import type { DeploymentFile } from "./deployments.ts";

class FileSystemError extends TaggedError("FileSystemError")<{
  path: string;
  message: string;
  cause: unknown;
}> {}

type WrittenFile = {
  readonly file: DeploymentFile;
  readonly path: string;
};

const USAGE =
  "Usage: node tools/deploy/src/cli.ts <broadcast run-latest.json> <deployments folder>";

const readBroadcast = (path: string): Promise<Result<string, FileSystemError>> =>
  Result.tryPromise({
    try: () => readFile(path, "utf8"),
    catch: (cause) =>
      new FileSystemError({ path, message: `Cannot read the broadcast log ${path}.`, cause }),
  });

const writeDeploymentFile =
  (folder: string) =>
  (file: DeploymentFile): Promise<Result<WrittenFile, FileSystemError>> => {
    const path = join(folder, file.path);
    return Result.tryPromise({
      try: async () => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, file.content);
        return { file, path };
      },
      catch: (cause) =>
        new FileSystemError({ path, message: `Cannot write the deployments file ${path}.`, cause }),
    });
  };

const summary = ({ file: { deployment }, path }: WrittenFile): string =>
  `${deployment.contract} ${deployment.address} -> ${path}`;

const record = (broadcastPath: string, folder: string) =>
  Result.gen(async function* () {
    const json = yield* Result.await(readBroadcast(broadcastPath));
    const files = yield* deploymentFiles(json);
    const written = yield* Result.await(
      Promise.all(files.map(writeDeploymentFile(folder))).then((results) => Result.all(results)),
    );
    return Result.ok(written.map(summary));
  });

const main = async (args: ReadonlyArray<string>): Promise<number> => {
  const [broadcastPath, folder] = args;
  if (broadcastPath === undefined || folder === undefined) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  return (await record(broadcastPath, folder)).match({
    ok: (lines) => {
      process.stdout.write(lines.map((line) => `${line}\n`).join(""));
      return 0;
    },
    err: (error) => {
      process.stderr.write(`${error.message}\n`);
      return 1;
    },
  });
};

process.exitCode = await main(process.argv.slice(2));
