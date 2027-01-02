import { Result } from "better-result";
import type { Address, Hex } from "viem";
import {
  BaseError,
  bytesToHex,
  ContractFunctionRevertedError,
  createPublicClient,
  createTestClient,
  createWalletClient,
  hexToBytes,
  http,
  keccak256,
} from "viem";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { encodeVerifyInput, verifyInput } from "xlayer-pqc/ml-dsa";
import type { CommitteeResult, NodeSignature } from "../../src/index.ts";
import { memoryNonceStore, nodeKeyFromSeed, openResultSigner } from "../../src/index.ts";
import type { TestNode } from "../committee-keys.ts";
import { TEST_NODES } from "../committee-keys.ts";
import { committed, startCommittee, stopAll, stopped } from "../committee-nodes.ts";
import { resultFields } from "../result-fields.ts";
import type { Anvil } from "./anvil.ts";
import { anvilPort, startAnvil } from "./anvil.ts";
import type { CommitteeSignatureEntry } from "./contracts.ts";
import {
  COMMITTEE_VERIFIER_ABI,
  encodeCommitteeSignatures,
  ML_DSA_65_PRECOMPILE,
  readArtifact,
  stubAcceptSlot,
} from "./contracts.ts";

const ACCEPTED: Hex = `0x${"00".repeat(31)}01`;

type Chain = {
  readonly verifier: Address;
  readonly rpcUrl: string;
};

let chain: Chain | undefined;
let started: Anvil | undefined;

const ready = (): Chain => chain ?? expect.fail("The local chain did not start.");

const clients = (rpcUrl: string) => ({
  public: createPublicClient({ chain: foundry, transport: http(rpcUrl) }),
  test: createTestClient({ chain: foundry, mode: "anvil", transport: http(rpcUrl) }),
  wallet: createWalletClient({ chain: foundry, transport: http(rpcUrl) }),
});

const nodeSignature = async (node: TestNode, nonce: bigint): Promise<NodeSignature> => {
  const signer = await openResultSigner({
    nodeId: node.nodeId,
    key: nodeKeyFromSeed(hexToBytes(node.seed)),
    store: memoryNonceStore(),
  });
  if (signer.isErr()) {
    return expect.fail(signer.error.message);
  }
  const signed = await signer.value.sign(resultFields(nonce));
  return signed.isOk() ? signed.value : expect.fail(signed.error.message);
};

const precompileInput = (signed: NodeSignature, node: TestNode): Uint8Array =>
  encodeVerifyInput(
    hexToBytes(node.publicKey),
    hexToBytes(signed.signature),
    hexToBytes(signed.digest),
  );

const acceptOnStub = async (rpcUrl: string, input: Uint8Array): Promise<void> => {
  expect(verifyInput(input)).toBe(true);
  await clients(rpcUrl).test.setStorageAt({
    address: ML_DSA_65_PRECOMPILE,
    index: stubAcceptSlot(input),
    value: ACCEPTED,
  });
};

const deployChain = async (anvil: Anvil): Promise<Chain> => {
  const stub = await readArtifact("PrecompileStub.sol", "PrecompileStub");
  const verifier = await readArtifact("CommitteeVerifier.sol", "CommitteeVerifier");
  if (stub.isErr() || verifier.isErr()) {
    return expect.fail(
      `${stub.isErr() ? stub.error : ""} ${verifier.isErr() ? verifier.error : ""}`,
    );
  }
  const { public: reader, test, wallet } = clients(anvil.rpcUrl);
  await test.setCode({
    address: ML_DSA_65_PRECOMPILE,
    bytecode: stub.value.deployedBytecode.object,
  });
  const [account] = await wallet.getAddresses();
  if (account === undefined) {
    return expect.fail("anvil has no unlocked account.");
  }
  const keyHashes = TEST_NODES.map((node) => keccak256(node.publicKey));
  const [first, second, third] = keyHashes;
  if (first === undefined || second === undefined || third === undefined) {
    return expect.fail("The test committee needs 3 keys.");
  }
  const hash = await wallet.deployContract({
    account,
    abi: COMMITTEE_VERIFIER_ABI,
    bytecode: verifier.value.bytecode.object,
    args: [[first, second, third]],
  });
  const receipt = await reader.waitForTransactionReceipt({ hash });
  return receipt.contractAddress === null || receipt.contractAddress === undefined
    ? expect.fail("CommitteeVerifier was not deployed.")
    : { verifier: receipt.contractAddress, rpcUrl: anvil.rpcUrl };
};

beforeAll(async () => {
  const port = anvilPort();
  if (port === undefined) {
    return expect.fail("Set ANVIL_PORT to a free port for the local chain.");
  }
  const anvil = await startAnvil(port);
  if (anvil.isErr()) {
    return expect.fail(anvil.error);
  }
  started = anvil.value;
  chain = await deployChain(anvil.value);
  return undefined;
}, 30_000);

afterAll(async () => {
  await stopAll();
  await started?.stop();
});

const entry = (signed: NodeSignature, node: TestNode): CommitteeSignatureEntry => ({
  node: signed.nodeId,
  publicKey: node.publicKey,
  signature: signed.signature,
});

const callVerify = (digest: Hex, entries: ReadonlyArray<CommitteeSignatureEntry>) =>
  Result.tryPromise({
    try: () =>
      clients(ready().rpcUrl).public.readContract({
        address: ready().verifier,
        abi: COMMITTEE_VERIFIER_ABI,
        functionName: "verify",
        args: [digest, encodeCommitteeSignatures(entries)],
      }),
    catch: (cause) => cause,
  });

const revertName = (cause: unknown): string | undefined => {
  const reverted =
    cause instanceof BaseError
      ? cause.walk((error) => error instanceof ContractFunctionRevertedError)
      : undefined;
  return reverted instanceof ContractFunctionRevertedError ? reverted.data?.errorName : undefined;
};

const signedByNodes = async (nonce: bigint, nodes: ReadonlyArray<TestNode>) => {
  const signatures = await Promise.all(nodes.map((node) => nodeSignature(node, nonce)));
  for (const [at, signed] of signatures.entries()) {
    const node = nodes[at] ?? expect.fail("A node is missing.");
    await acceptOnStub(ready().rpcUrl, precompileInput(signed, node));
  }
  const [first] = signatures;
  return {
    digest: first?.digest ?? expect.fail("No node signed."),
    entries: signatures.map((signed, at) =>
      entry(signed, nodes[at] ?? expect.fail("A node is missing.")),
    ),
  };
};

const changeLastByte = (hex: Hex): Hex => {
  const bytes = hexToBytes(hex);
  return bytesToHex(bytes.with(-1, (bytes.at(-1) ?? 0) ^ 0x01));
};

const [node1, node2, node3] = TEST_NODES;

describe("node signatures on a local chain", () => {
  it("pass CommitteeVerifier with 2 of the 3 nodes", async () => {
    const { digest, entries } = await signedByNodes(1n, [node1, node3]);
    const result = await callVerify(digest, entries);
    expect(result.isOk()).toBe(true);
  });

  it("pass CommitteeVerifier with all 3 nodes", async () => {
    const { digest, entries } = await signedByNodes(2n, [node1, node2, node3]);
    const result = await callVerify(digest, entries);
    expect(result.isOk()).toBe(true);
  });

  it("fail CommitteeVerifier with a changed byte in a signature", async () => {
    const { digest, entries } = await signedByNodes(3n, [node1, node2]);
    const [first, second] = entries;
    if (first === undefined || second === undefined) {
      return expect.fail("Two signatures are needed.");
    }
    const changed = changeLastByte(second.signature);
    const result = await callVerify(digest, [first, { ...second, signature: changed }]);
    expect(result.isErr() && revertName(result.error)).toBe("InvalidSignature");
  });
});

const testNode = (nodeId: number): TestNode =>
  TEST_NODES[nodeId - 1] ?? expect.fail(`There is no test node ${nodeId}.`);

const onChain = async (result: CommitteeResult) => {
  for (const signed of result.signatures) {
    await acceptOnStub(ready().rpcUrl, precompileInput(signed, testNode(signed.nodeId)));
  }
  return callVerify(
    result.digest,
    result.signatures.map((signed) => entry(signed, testNode(signed.nodeId))),
  );
};

describe("a result from 3 local nodes on a local chain", () => {
  it("passes CommitteeVerifier with the signatures of all 3 nodes", async () => {
    const { leader } = await startCommittee();
    const result = await committed(leader, "chain-3");
    expect(result.signatures).toHaveLength(3);
    expect((await onChain(result)).isOk()).toBe(true);
  });

  it("passes CommitteeVerifier with 2 signatures when node 2 is stopped", async () => {
    const { leader } = await startCommittee({ nodes: { 2: { url: await stopped() } } });
    const result = await committed(leader, "chain-2");
    expect(result.signatures.map((signed) => signed.nodeId)).toEqual([1, 3]);
    expect((await onChain(result)).isOk()).toBe(true);
  });
});
