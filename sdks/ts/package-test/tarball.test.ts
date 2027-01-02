import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite-plus";
import { beforeAll, describe, expect, it } from "vite-plus/test";

const SDK_DIR = join(import.meta.dirname, "..");
const WORK_DIR = join(SDK_DIR, ".package-test");
const UNPACKED_DIR = join(WORK_DIR, "unpacked", "package");
const CONSUMER_DIR = join(WORK_DIR, "consumer");
const ENTRIES = [
  "@ghostbags/sdk",
  "@ghostbags/sdk/actions",
  "@ghostbags/sdk/chains",
  "@ghostbags/sdk/prover-worker",
];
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
  [...code.matchAll(/(?<!["\w.])(?:from|import)\s*\(?\s*"([^".][^"]*)"/g)].flatMap(
    ([, specifier]) => (specifier === undefined ? [] : [specifier]),
  );

const distCode = (): ReadonlyArray<string> =>
  readdirSync(join(UNPACKED_DIR, "dist"))
    .filter((name) => name.endsWith(".mjs"))
    .map((name) => readFileSync(join(UNPACKED_DIR, "dist", name), "utf8"));

type BrowserBundle = { readonly code: string; readonly assets: ReadonlyArray<string> };

const bundleForBrowser = async (name: string, script: string): Promise<BrowserBundle> => {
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
  const assets = readdirSync(join(outDir, "assets"));
  return {
    code: assets
      .filter((file) => file.endsWith(".js"))
      .map((file) => readFileSync(join(outDir, "assets", file), "utf8"))
      .join("\n"),
    assets,
  };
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
const { readFileSync } = await import("node:fs");
const { createRequire } = await import("node:module");
const { bagSeedToMnemonic, createBagSeed, loadCrypto, mnemonicToBagSeed, openBag } = await import("@ghostbags/sdk");
const require = createRequire(import.meta.url + "/");
await loadCrypto({ wasm: readFileSync(require.resolve("@orbinum/crypto/orbinum_crypto_bg.wasm")) });
const seed = createBagSeed();
const words = bagSeedToMnemonic(seed);
const restored = openBag(mnemonicToBagSeed(words));
const bag = { wordCount: words.split(" ").length, sameOwner: restored.owner === openBag(seed).owner, account: restored.account };
const { provePrivateSend } = await import("@ghostbags/sdk/actions");
const { verifyTransfer } = await import("@orbinum/crypto");
const poolClient = createGhostClient({
  chain: { ...xLayerTestnet, contracts: { ...xLayerTestnet.contracts, ghostPool: { address: "0x5eed00000000000000000000000000000000a001" } } },
  transport: http("https://testrpc.xlayer.tech"),
});
const path = Array.from({ length: 20 }, () => ({ sibling: "00".repeat(48), right: false }));
const sent = await provePrivateSend(poolClient, {
  bag: restored,
  inputs: [{ value: 10n, blinding: "05".repeat(48), path }],
  outputs: [{ value: 8n, owner: restored.owner, blinding: "06".repeat(48) }],
  asset: 1,
  fee: 2n,
  memos: [new Uint8Array(101), new Uint8Array(101)],
});
verifyTransfer(JSON.stringify(sent.statement), sent.proof);
const proof = { air: sent.statement.air, verified: true };
console.log(JSON.stringify({ names, chainId: client.chain.id, bag, proof }));
`;

const consumerTypes = `
import {
  bagBalance,
  createGhostClient,
  deriveAccountKey,
  deriveAppKey,
  exportViewKey,
  fallback,
  http,
  isGhostBagsError,
  loadBagSeed,
  openBag,
  planMerges,
  workerProver,
} from "@ghostbags/sdk";
import type {
  Bag,
  BagNote,
  BagSeedStorage,
  BagState,
  ExportViewKeyErrorType,
  MergePlan,
  TransferProof,
  ViewNote,
  ViewState,
} from "@ghostbags/sdk";
import {
  getAppEarnings,
  getBundle,
  getGhostAccount,
  getShieldStatus,
  ghostActions,
  prepareAppChange,
  prepareRegisterApp,
  prepareSend,
  prepareShield,
  prepareUnshield,
  provePrivateSend,
  scanBag,
  scanViewKey,
  submitSend,
  submitShield,
  submitUnshield,
} from "@ghostbags/sdk/actions";
import type {
  AppChangePlan,
  GetAppEarningsErrorType,
  GetBundleErrorType,
  GetGhostAccountErrorType,
  GetShieldStatusErrorType,
  GhostAccountExecutePlan,
  PrepareGhostAccountExecuteErrorType,
  SubmitGhostAccountExecuteErrorType,
  PrepareAppChangeErrorType,
  PrepareRegisterAppErrorType,
  SubmitAppChangeErrorType,
  TokenEarnings,
  PrepareShieldErrorType,
  ProvePrivateSendErrorType,
  RegisterAppPlan,
  PlanStep,
  PrepareSendErrorType,
  ScanBagErrorType,
  ScanViewKeyErrorType,
  SendPlan,
  SendStatus,
  ShieldPlan,
  SubmitSendErrorType,
  SubmitShieldErrorType,
  PrepareUnshieldErrorType,
  SubmitUnshieldErrorType,
  UnshieldPlan,
} from "@ghostbags/sdk/actions";
import { serveProver } from "@ghostbags/sdk/prover-worker";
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

export const lowerFee = async (bagSeed: Uint8Array): Promise<bigint> => {
  const change: AppChangePlan = await prepareAppChange(client, {
    appKey: deriveAppKey(bagSeed, 0),
    appId: 7,
    feeBps: 10,
  });
  const pending = (await client.getApp({ appId: 7 })).pendingFeeIncrease;
  return change.feeTiming === "now" && pending === undefined
    ? (await client.submitAppChange(change)).feeEffectiveAt
    : 0n;
};

export const changeFailure = (
  error: PrepareAppChangeErrorType | SubmitAppChangeErrorType,
): string => error._tag;

export const earned = async (): Promise<ReadonlyArray<TokenEarnings>> =>
  (await getAppEarnings(client, { appId: 7 })).earnings;

export const sendFromGhostAccount = async (bagSeed: Uint8Array): Promise<bigint> => {
  const accountKey = deriveAccountKey(bagSeed, 0);
  const account = await getGhostAccount(client, { accountKey });
  if (!account.deployed) {
    await client.submitDeployGhostAccount(await client.prepareDeployGhostAccount({ accountKey }));
  }
  const call: GhostAccountExecutePlan = await client.prepareGhostAccountExecute({
    accountKey,
    to: "0x0000000000000000000000000000000000000002",
    data: "0x",
  });
  return (await client.submitGhostAccountExecute(call)).nonce;
};

export const ghostAccountFailure = (
  error: GetGhostAccountErrorType | PrepareGhostAccountExecuteErrorType | SubmitGhostAccountExecuteErrorType,
): string => error._tag;

export const earningsFailure = (error: GetAppEarningsErrorType): string => error._tag;

export const proveInWorker = (bag: Bag, worker: Worker): Promise<TransferProof> =>
  provePrivateSend(
    createGhostClient({
      chain: xLayerTestnet,
      transport: http("https://testrpc.xlayer.tech"),
      prover: workerProver(worker),
    }),
    {
      bag,
      inputs: [],
      outputs: [],
      asset: 1,
      fee: 2000n,
      memos: [new Uint8Array(101), new Uint8Array(101)],
    },
  );

export const proveFailure = (error: ProvePrivateSendErrorType): string => error._tag;

export const serveInWorker = (): void => serveProver(self);

export const shield = async (bag: Bag, state: BagState): Promise<bigint> => {
  const shieldPlan: ShieldPlan = await prepareShield(client, {
    bag,
    state,
    token: "0x0000000000000000000000000000000000000002",
    amount: 100_000n,
  });
  const fees: bigint = shieldPlan.protocolFee + shieldPlan.appFee;
  return fees >= 0n ? (await client.submitShield(shieldPlan)).shieldId : 0n;
};

export const resubmit = (shieldPlan: ShieldPlan) => submitShield(client, shieldPlan);

export const shieldFailure = (error: PrepareShieldErrorType | SubmitShieldErrorType): string =>
  error._tag;

export const unshield = async (bag: Bag, state: BagState): Promise<string> => {
  const unshieldPlan: UnshieldPlan = await prepareUnshield(client, {
    bag,
    state,
    token: "0x0000000000000000000000000000000000000002",
    amount: 100_000n,
    recipient: "0x0000000000000000000000000000000000000003",
  });
  const mergeFees: ReadonlyArray<bigint> = unshieldPlan.merges.map((merge) => merge.fee);
  const fees: bigint =
    unshieldPlan.protocolFee + unshieldPlan.appFee + unshieldPlan.networkFee + unshieldPlan.mergeFees;
  const landed = await submitUnshield(client, {
    ...unshieldPlan,
    onStatus: () => undefined,
    onStep: (step: PlanStep) => mergeFees.at(step.step),
  });
  return fees >= 0n ? landed.transactionHash : (await client.submitUnshield(unshieldPlan)).proofHash;
};

export const unshieldFailure = (
  error: PrepareUnshieldErrorType | SubmitUnshieldErrorType,
): string => error._tag;

export const receiverOwner = async (ghostAddress: string): Promise<string> =>
  (await getBundle(client, { ghostAddress })).owner;

export const registerOwnBundle = async (bag: Bag): Promise<bigint> =>
  (await client.submitRegisterBundle(await client.prepareRegisterBundle({ bag }))).blockNumber;

export const bundleFailure = (error: GetBundleErrorType): string => error._tag;

export const shieldStatus = async (shieldId: bigint): Promise<string> =>
  (await getShieldStatus(client, { shieldId })).status;

export const ownShieldStatus = async (shieldId: bigint): Promise<string> =>
  (await client.getShieldStatus({ shieldId })).status;

export const shieldStatusFailure = (error: GetShieldStatusErrorType): string => error._tag;

export const balance = async (bag: Bag, state?: BagState): Promise<bigint> => {
  const scanned: BagState = await scanBag(client, state === undefined ? { bag } : { bag, state });
  const again: BagState = await client.scanBag({ bag, state: scanned });
  const notes: ReadonlyArray<BagNote> = again.notes;
  return notes.length >= 0 ? bagBalance(again, "0x0000000000000000000000000000000000000002") : 0n;
};

export const scanFailure = (error: ScanBagErrorType): string => error._tag;

export const mergeCount = (notes: ReadonlyArray<BagNote>): number => {
  const merges: MergePlan = planMerges(notes, { amount: 40n, fee: 1n, action: "unshield" });
  return merges.status === "planned" ? merges.merges.length : -1;
};

export const audit = async (bag: Bag, state: BagState): Promise<ReadonlyArray<string>> => {
  const viewKey: string = exportViewKey(bag, state);
  const viewed: ViewState = await scanViewKey(client, { viewKey });
  const again: ViewState = await client.scanViewKey({ viewKey, state: viewed });
  const notes: ReadonlyArray<ViewNote> = again.notes;
  return notes.map((note) => note.direction + " " + note.spent);
};

export const exportFailure = (error: ExportViewKeyErrorType): string => error._tag;

export const auditFailure = (error: ScanViewKeyErrorType): string => error._tag;

export const send = async (bag: Bag, state: BagState, to: string): Promise<bigint> => {
  const plan: SendPlan = await prepareSend(client, {
    bag,
    state,
    to,
    token: "0x0000000000000000000000000000000000000002",
    amount: 40n,
  });
  const statuses: Array<SendStatus["status"]> = [];
  const sent = await submitSend(client, { ...plan, onStatus: (status) => statuses.push(status.status) });
  const again = await client.submitSend(await client.prepareSend({ bag, state: plan.state, to, token: plan.token, amount: 1n }));
  return plan.fees.network + sent.blockNumber + again.nonce + BigInt(statuses.length);
};

export const sendFailure = (error: PrepareSendErrorType | SubmitSendErrorType): string =>
  error._tag;

export const tagOf = (error: unknown): string => {
  if (!isGhostBagsError(error)) {
    return "other";
  }
  switch (error._tag) {
    case "AppChangeFailedError":
    case "AppChangeRejectedError":
    case "AppKeyAlreadyRegisteredError":
    case "AppRegistrationFailedError":
    case "AppRegistrationRejectedError":
    case "BagSeedExistsError":
    case "BagSeedNotFoundError":
    case "BagSeedStorageError":
    case "BagStateMismatchError":
    case "BundleAlreadyRegisteredError":
    case "BundleNotFoundError":
    case "BundleNotRegisteredError":
    case "BundleRegistrationFailedError":
    case "BundleRegistrationRejectedError":
    case "ContractNotDeployedError":
    case "CryptoLoadError":
    case "CryptoNotLoadedError":
    case "GhostAccountAlreadyDeployedError":
    case "GhostAccountFailedError":
    case "GhostAccountNotDeployedError":
    case "GhostAccountRejectedError":
    case "IndexerUnavailableError":
    case "InsufficientBalanceError":
    case "InvalidAccountKeyError":
    case "InvalidAccountKeyIndexError":
    case "InvalidAmountTextError":
    case "InvalidAppChangeError":
    case "InvalidAppFeeError":
    case "InvalidAppKeyError":
    case "InvalidAppKeyIndexError":
    case "InvalidAppRegistrationError":
    case "InvalidBagSeedError":
    case "InvalidDecimalsError":
    case "InvalidEncryptedBagSeedError":
    case "InvalidGhostAccountCallError":
    case "InvalidGhostAddressError":
    case "InvalidIndexerNotesError":
    case "InvalidKeyBundleError":
    case "InvalidMemoNoteError":
    case "InvalidMnemonicError":
    case "InvalidPasswordError":
    case "InvalidPrivateKeyError":
    case "InvalidPrivateSendError":
    case "InvalidSendAmountError":
    case "InvalidShieldAmountError":
    case "InvalidUnshieldError":
    case "InvalidViewKeyError":
    case "InvalidWalletRequestError":
    case "KeyBundleMismatchError":
    case "MergedNoteNotFoundError":
    case "NoSpendingKeyError":
    case "NoteNotInTreeError":
    case "NoteTooSmallError":
    case "NoWalletAccountError":
    case "ProverTimeoutError":
    case "ProverWorkerError":
    case "RefundFailedError":
    case "RefundNotAvailableError":
    case "RefundRejectedError":
    case "RpcRequestError":
    case "SendNotLandedError":
    case "SendRejectedError":
    case "ServiceNotConfiguredError":
    case "ShieldFailedError":
    case "ShieldNotFoundError":
    case "ShieldRejectedError":
    case "TransferProveError":
    case "UnknownAppError":
    case "UnknownAssetError":
    case "UnknownShieldStatusError":
    case "UnshieldNotLandedError":
    case "UnshieldProveError":
    case "UnshieldRejectedError":
    case "ValueNotConservedError":
    case "VerifierUnavailableError":
    case "ViewKeyMismatchError":
    case "WalletRejectedError":
    case "WrongAppKeyError":
    case "WrongPasswordError":
      return error._tag;
  }
};

export const ownerOf = async (storage: BagSeedStorage, password: string): Promise<string> => {
  const bag: Bag = openBag(await loadBagSeed({ storage, password }));
  return bag.owner;
};
`;

const sourceExportNames = async (): Promise<Readonly<Record<string, ReadonlyArray<string>>>> => ({
  "@ghostbags/sdk": Object.keys(await import("../src/index.ts")).toSorted(),
  "@ghostbags/sdk/actions": Object.keys(await import("../src/actions/index.ts")).toSorted(),
  "@ghostbags/sdk/chains": Object.keys(await import("../src/chains/index.ts")).toSorted(),
  "@ghostbags/sdk/prover-worker": Object.keys(
    await import("../src/prover/prover-worker.ts"),
  ).toSorted(),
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

  it("has the 4 entry points, each with types", () => {
    const files = run("find", [".", "-type", "f"], UNPACKED_DIR).trim().split("\n").toSorted();
    const exportsField = manifestField("exports");

    expect(exportsField.map(([name]) => name)).toStrictEqual([
      ".",
      "./actions",
      "./chains",
      "./prover-worker",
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
      bag: { wordCount: 24, sameOwner: true, account: 0 },
      proof: { air: "orbinum/transfer/v1-n2", verified: true },
    });
  });

  it("type-checks in a strict TypeScript project", () => {
    expect(run(join(SDK_DIR, "node_modules", ".bin", "tsc"), ["-p", "."], CONSUMER_DIR)).toBe("");
  });

  it("bundles for the browser from the main, actions and chains entry points", async () => {
    const { code, assets } = await bundleForBrowser(
      "all",
      `import { createBagSeed, createGhostClient, custom, isGhostBagsError, loadBagSeed, loadCrypto, openBag, saveBagSeed } from "@ghostbags/sdk";
import { ghostActions } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";
const client = createGhostClient({ chain: xLayerTestnet, transport: custom(window.ethereum) }).extend(ghostActions);
console.log(client.chain.name, isGhostBagsError(new Error("x")));
await loadCrypto();
await saveBagSeed({ storage: window.localStorage, seed: createBagSeed(), password: "browser" });
console.log(openBag(await loadBagSeed({ storage: window.localStorage, password: "browser" })).owner);
`,
    );

    expect(code).toContain("X Layer Testnet");
    expect(code).toContain("WalletRejectedError");
    expect(code).toContain("xchacha20");
    expect(code).not.toMatch(/node:|__vite-browser-external/);
    expect(assets.filter((file) => file.endsWith(".wasm"))).toHaveLength(1);
  });

  it("bundles the prover worker for the browser", async () => {
    writeFiles(CONSUMER_DIR, {
      "prover.worker.js": `import { serveProver } from "@ghostbags/sdk/prover-worker";
serveProver(self);
`,
    });
    const { code, assets } = await bundleForBrowser(
      "worker",
      `import { createGhostClient, custom, workerProver } from "@ghostbags/sdk";
import { provePrivateSend } from "@ghostbags/sdk/actions";
import { xLayerTestnet } from "@ghostbags/sdk/chains";
const worker = new Worker(new URL("./prover.worker.js", import.meta.url), { type: "module" });
const client = createGhostClient({ chain: xLayerTestnet, transport: custom(window.ethereum), prover: workerProver(worker) });
console.log(provePrivateSend.name, client.prover.type);
`,
    );

    expect(code).toContain("ghostbags/prove-transfer/1");
    expect(assets.filter((file) => /^prover\.worker-.*\.js$/.test(file))).toHaveLength(1);
    expect(code).not.toMatch(/node:|__vite-browser-external/);
    expect(assets.filter((file) => file.endsWith(".wasm"))).toHaveLength(1);
  });

  it("leaves out what a browser app does not import", async () => {
    const { code } = await bundleForBrowser(
      "chains-only",
      `import { xLayerTestnet } from "@ghostbags/sdk/chains";
console.log(xLayerTestnet.name);
`,
    );

    expect(code).toContain("X Layer Testnet");
    expect(code).not.toContain("https://rpc.xlayer.tech");
    expect(code).not.toContain("WalletRejectedError");
    expect(code).not.toContain("createGhostClient");
    expect(code).not.toContain("argon2");
    expect(code).not.toContain("orbinum");
  });
});
