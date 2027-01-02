import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite-plus";
import { beforeAll, describe, expect, it } from "vite-plus/test";

const SDK_DIR = join(import.meta.dirname, "..");
const WORK_DIR = join(SDK_DIR, ".package-test");
const UNPACKED_DIR = join(WORK_DIR, "unpacked", "package");
const CONSUMER_DIR = join(WORK_DIR, "consumer");
const ENTRIES = ["@ghostbags/sdk", "@ghostbags/sdk/actions", "@ghostbags/sdk/chains"];
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const run = (command: string, args: ReadonlyArray<string>, cwd: string): string =>
  execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const writeFiles = (dir: string, files: Readonly<Record<string, string>>): void => {
  mkdirSync(dir, { recursive: true });
  Object.entries(files).forEach(([name, text]) => writeFileSync(join(dir, name), text));
};

const stringEntries = (record: unknown): ReadonlyArray<readonly [string, unknown]> =>
  typeof record === "object" && record !== null ? Object.entries(record) : [];

const manifestField = (field: string): ReadonlyArray<readonly [string, unknown]> =>
  stringEntries(
    stringEntries(JSON.parse(readFileSync(join(UNPACKED_DIR, "package.json"), "utf8"))).find(
      ([name]) => name === field,
    )?.[1],
  );

const packageName = (specifier: string): string =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

const bareImports = (code: string): ReadonlyArray<string> =>
  [...code.matchAll(/(?:from|import)\s*\(?\s*"([^".][^"]*)"/g)].flatMap(([, specifier]) =>
    specifier === undefined ? [] : [specifier],
  );

const distCode = (): ReadonlyArray<string> =>
  readdirSync(join(UNPACKED_DIR, "dist"))
    .filter((name) => name.endsWith(".mjs"))
    .map((name) => readFileSync(join(UNPACKED_DIR, "dist", name), "utf8"));

const bundleForBrowser = async (name: string, script: string): Promise<string> => {
  const outDir = join(WORK_DIR, `browser-${name}`);
  writeFiles(CONSUMER_DIR, {
    [`${name}.html`]: `<!doctype html><script type="module" src="./${name}.js"></script>`,
    [`${name}.js`]: script,
  });
  await build({
    root: CONSUMER_DIR,
    configFile: false,
    logLevel: "silent",
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      rolldownOptions: { input: join(CONSUMER_DIR, `${name}.html`) },
    },
  });
  return readdirSync(join(outDir, "assets"))
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(join(outDir, "assets", file), "utf8"))
    .join("\n");
};

const exportNamesScript = `
const entries = ${JSON.stringify(ENTRIES)};
const names = {};
for (const entry of entries) {
  names[entry] = Object.keys(await import(entry)).toSorted();
}
const { createGhostClient, http } = await import("@ghostbags/sdk");
const { xLayerTestnet } = await import("@ghostbags/sdk/chains");
const client = createGhostClient({ chain: xLayerTestnet, transport: http("https://testrpc.xlayer.tech") });
console.log(JSON.stringify({ names, chainId: client.chain.id }));
`;

const consumerTypes = `
import { createGhostClient, deriveAppKey, fallback, http, isGhostBagsError } from "@ghostbags/sdk";
import { ghostActions, prepareRegisterApp } from "@ghostbags/sdk/actions";
import type { PrepareRegisterAppErrorType, RegisterAppPlan } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";

const client = createGhostClient({
  chain: xLayerTestnet,
  appId: 7,
  transport: http("https://testrpc.xlayer.tech"),
  verifiers: fallback([http("https://node1.example"), http("https://node2.example")]),
}).extend(ghostActions);

export const chainId: number = client.chain.id;

export const plan = (bagSeed: Uint8Array): Promise<RegisterAppPlan> =>
  prepareRegisterApp(client, {
    appKey: deriveAppKey(bagSeed, 0),
    account: "0x0000000000000000000000000000000000000001",
    name: "Consumer Wallet",
    feeRecipient: "0x0000000000000000000000000000000000000001",
    feeBps: 30,
  });

export const prepareFailure = (error: PrepareRegisterAppErrorType): string => error._tag;

export const tagOf = (error: unknown): string => {
  if (!isGhostBagsError(error)) {
    return "other";
  }
  switch (error._tag) {
    case "AppKeyAlreadyRegisteredError":
    case "AppRegistrationFailedError":
    case "AppRegistrationRejectedError":
    case "ContractNotDeployedError":
    case "InvalidAmountTextError":
    case "InvalidAppFeeError":
    case "InvalidAppKeyError":
    case "InvalidAppKeyIndexError":
    case "InvalidAppRegistrationError":
    case "InvalidBagSeedError":
    case "InvalidDecimalsError":
    case "RpcRequestError":
    case "WalletRejectedError":
      return error._tag;
  }
};
`;

const sourceExportNames = async (): Promise<Readonly<Record<string, ReadonlyArray<string>>>> => ({
  "@ghostbags/sdk": Object.keys(await import("../src/index.ts")).toSorted(),
  "@ghostbags/sdk/actions": Object.keys(await import("../src/actions/index.ts")).toSorted(),
  "@ghostbags/sdk/chains": Object.keys(await import("../src/chains/index.ts")).toSorted(),
});

beforeAll(() => {
  rmSync(WORK_DIR, { recursive: true, force: true });
  mkdirSync(join(WORK_DIR, "unpacked"), { recursive: true });
  run("vp", ["pm", "pack", "--pack-destination", WORK_DIR], SDK_DIR);
  const tarball = readdirSync(WORK_DIR).find((name) => name.endsWith(".tgz")) ?? "";
  run("tar", ["-xzf", join(WORK_DIR, tarball), "-C", join(WORK_DIR, "unpacked")], WORK_DIR);
  writeFiles(CONSUMER_DIR, {
    "package.json": JSON.stringify({
      name: "ghostbags-sdk-consumer",
      private: true,
      type: "module",
      dependencies: { "@ghostbags/sdk": `file:../${tarball}` },
    }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        target: "es2022",
        module: "nodenext",
        moduleResolution: "nodenext",
        lib: ["es2023", "dom"],
        types: [],
        strict: true,
        exactOptionalPropertyTypes: true,
        noEmit: true,
        skipLibCheck: false,
      },
      files: ["types.ts"],
    }),
    "types.ts": consumerTypes,
  });
  run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts"], CONSUMER_DIR);
}, 300_000);

describe("the packed @ghostbags/sdk tarball", () => {
  it("is a public 0.0.x release with exact dependency versions", () => {
    const manifest = readFileSync(join(UNPACKED_DIR, "package.json"), "utf8");
    const dependencies = manifestField("dependencies");

    expect(JSON.parse(manifest)).toMatchObject({
      name: "@ghostbags/sdk",
      version: expect.stringMatching(/^0\.0\.\d+$/),
      type: "module",
      sideEffects: false,
      publishConfig: { access: "public" },
    });
    expect(JSON.parse(manifest)).not.toHaveProperty("private");
    expect(manifest).not.toMatch(/workspace:|catalog:/);
    expect(dependencies.length).toBeGreaterThan(0);
    dependencies.forEach(([, version]) => expect(version).toMatch(EXACT_VERSION));
  });

  it("has the 3 entry points, each with types", () => {
    const files = run("find", [".", "-type", "f"], UNPACKED_DIR).trim().split("\n").toSorted();
    const exportsField = manifestField("exports");

    expect(exportsField.map(([name]) => name)).toStrictEqual([
      ".",
      "./actions",
      "./chains",
      "./package.json",
    ]);
    exportsField
      .filter(([name]) => name !== "./package.json")
      .forEach(([, target]) => {
        expect(files).toContain(String(target));
        expect(files).toContain(String(target).replace(/\.mjs$/, ".d.mts"));
      });
    expect(files.filter((file) => !file.startsWith("./dist/"))).toStrictEqual(
      expect.arrayContaining(["./package.json", "./README.md"]),
    );
  });

  it("imports only its declared dependencies, with workspace code bundled in", () => {
    const declared = manifestField("dependencies").map(([name]) => name);
    const imported = [...new Set(distCode().flatMap(bareImports).map(packageName))];

    expect(imported.length).toBeGreaterThan(0);
    imported.forEach((name) => {
      expect(name).not.toMatch(/^@ghostbags\//);
      expect(name).not.toMatch(/^node:/);
      expect(declared).toContain(name);
    });
  });

  it("imports in Node with every export of the source entry points", async () => {
    const output = run(
      process.execPath,
      ["--input-type=module", "-e", exportNamesScript],
      CONSUMER_DIR,
    );

    expect(JSON.parse(output)).toStrictEqual({
      names: await sourceExportNames(),
      chainId: 1952,
    });
  });

  it("type-checks in a strict TypeScript project", () => {
    expect(run(join(SDK_DIR, "node_modules", ".bin", "tsc"), ["-p", "."], CONSUMER_DIR)).toBe("");
  });

  it("bundles for the browser from all 3 entry points", async () => {
    const code = await bundleForBrowser(
      "all",
      `import { createGhostClient, custom, isGhostBagsError } from "@ghostbags/sdk";
import { ghostActions } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";
const client = createGhostClient({ chain: xLayerTestnet, transport: custom(window.ethereum) }).extend(ghostActions);
console.log(client.chain.name, isGhostBagsError(new Error("x")));
`,
    );

    expect(code).toContain("X Layer Testnet");
    expect(code).toContain("WalletRejectedError");
    expect(code).not.toMatch(/node:|__vite-browser-external/);
  });

  it("leaves out what a browser app does not import", async () => {
    const code = await bundleForBrowser(
      "chains-only",
      `import { xLayerTestnet } from "@ghostbags/sdk/chains";
console.log(xLayerTestnet.name);
`,
    );

    expect(code).toContain("X Layer Testnet");
    expect(code).not.toContain("https://rpc.xlayer.tech");
    expect(code).not.toContain("WalletRejectedError");
    expect(code).not.toContain("createGhostClient");
  });
});
