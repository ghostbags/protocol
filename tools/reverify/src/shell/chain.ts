import { Result, TaggedError } from "better-result";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  getAddress,
  http,
  parseAbi,
} from "viem";
import type { Address, Hex } from "viem";
import { ML_DSA_65_PRECOMPILE, RESULT_KIND_CODE } from "@ghostbags/crypto";
import { precompileInput } from "../committee-check.ts";
import type { SignatureObservation } from "../committee-check.ts";
import { NotAPoolResultCallError, POOL_RESULT_ABI } from "../pool-call.ts";
import type { PoolCall } from "../pool-call.ts";
import { POOL_NOTE_EVENTS } from "../pool-logs.ts";
import type { RawPoolLog } from "../pool-logs.ts";

export class ChainReadError extends TaggedError("ChainReadError")<{
  message: string;
  cause: unknown;
}> {}

export type ResultTransactionError = ChainReadError | NotAPoolResultCallError;

export type ResultTransaction = {
  readonly hash: Hex;
  readonly chainId: bigint;
  readonly pool: Address;
  readonly blockNumber: bigint;
  readonly input: Hex;
  readonly landed: boolean;
};

export type CommitteeObservations = {
  readonly poolDigest: Hex;
  readonly committeeVerifier: Address;
  readonly signatures: ReadonlyArray<SignatureObservation>;
  readonly committeeVerifierAccepts: boolean;
};

export type PoolLogRange = {
  readonly pool: Address;
  readonly fromBlock: bigint;
  readonly toBlock: bigint | undefined;
  readonly logRange: bigint;
};

export type PoolHistory = {
  readonly chainId: bigint;
  readonly toBlock: bigint;
  readonly logs: ReadonlyArray<RawPoolLog>;
  readonly currentRoot: Hex;
};

const POOL_READ_ABI = parseAbi([
  "function proofVerifier() view returns (address)",
  "function currentRoot() view returns (bytes)",
]);

const COMMITTEE_VERIFIER_ABI = parseAbi([
  "function keyHash(uint8 node) view returns (bytes32)",
  "function verify(bytes32 digest, bytes signatures) view",
]);

const READ_ATTEMPTS = 5;
const RETRY_MS = 500;

const readChain = <T>(
  message: string,
  read: () => Promise<T>,
): Promise<Result<T, ChainReadError>> =>
  Result.tryPromise(
    { try: read, catch: (cause) => new ChainReadError({ message, cause }) },
    { retry: { times: READ_ATTEMPTS - 1, delayMs: RETRY_MS, backoff: "constant" } },
  );

const isRevert = (cause: unknown): boolean =>
  cause instanceof BaseError &&
  cause.walk((inner) => inner instanceof ContractFunctionRevertedError) !== null;

export type ReverifyChain = {
  readonly resultTransaction: (
    hash: Hex,
  ) => Promise<Result<ResultTransaction, ResultTransactionError>>;
  readonly committeeObservations: (
    transaction: ResultTransaction,
    call: PoolCall,
    digest: Hex,
  ) => Promise<Result<CommitteeObservations, ChainReadError>>;
  readonly poolHistory: (range: PoolLogRange) => Promise<Result<PoolHistory, ChainReadError>>;
};

const blockRanges = (
  fromBlock: bigint,
  toBlock: bigint,
  size: bigint,
): ReadonlyArray<{ readonly from: bigint; readonly to: bigint }> =>
  toBlock < fromBlock
    ? []
    : Array.from({ length: Number((toBlock - fromBlock) / size) + 1 }, (_, at) => {
        const from = fromBlock + BigInt(at) * size;
        const last = from + size - 1n;
        return { from, to: last > toBlock ? toBlock : last };
      });

const toRawLog = (log: {
  readonly address: Address;
  readonly topics: ReadonlyArray<Hex>;
  readonly data: Hex;
  readonly blockNumber: bigint | null;
  readonly transactionHash: Hex | null;
  readonly logIndex: number | null;
}): ReadonlyArray<RawPoolLog> =>
  log.blockNumber === null || log.transactionHash === null || log.logIndex === null
    ? []
    : [
        {
          address: log.address,
          topics: log.topics,
          data: log.data,
          blockNumber: log.blockNumber,
          transactionHash: log.transactionHash,
          logIndex: log.logIndex,
        },
      ];

export const reverifyChain = (rpcUrl: string): ReverifyChain => {
  const client = createPublicClient({ transport: http(rpcUrl, { retryCount: 0 }) });
  const resultTransaction = (
    hash: Hex,
  ): Promise<Result<ResultTransaction, ResultTransactionError>> =>
    Result.gen(async function* () {
      const chainId = yield* Result.await(
        readChain("Cannot read the chain ID from the RPC.", () => client.getChainId()),
      );
      const transaction = yield* Result.await(
        readChain(`Cannot read the transaction ${hash}.`, () => client.getTransaction({ hash })),
      );
      const receipt = yield* Result.await(
        readChain(`Cannot read the receipt of the transaction ${hash}.`, () =>
          client.getTransactionReceipt({ hash }),
        ),
      );
      if (transaction.to === null) {
        return Result.err(
          new NotAPoolResultCallError({
            message: `The transaction ${hash} deploys a contract. It is not a Pool call.`,
            cause: undefined,
          }),
        );
      }
      return Result.ok({
        hash,
        chainId: BigInt(chainId),
        pool: getAddress(transaction.to),
        blockNumber: receipt.blockNumber,
        input: transaction.input,
        landed: receipt.status === "success",
      });
    });

  const verifierAccepts = (
    verifier: Address,
    digest: Hex,
    call: PoolCall,
    blockNumber: bigint,
  ): Promise<Result<boolean, ChainReadError>> =>
    Result.tryPromise({
      try: async () => {
        await client.readContract({
          address: verifier,
          abi: COMMITTEE_VERIFIER_ABI,
          functionName: "verify",
          args: [digest, call.encodedSignatures],
          blockNumber,
        });
        return true;
      },
      catch: (cause) => cause,
    }).then((result) =>
      result.isOk() || isRevert(result.error)
        ? Result.ok(result.isOk())
        : Result.err(
            new ChainReadError({
              message: `Cannot call verify on the CommitteeVerifier ${verifier}.`,
              cause: result.error,
            }),
          ),
    );

  const observeSignature =
    (verifier: Address, digest: Hex, blockNumber: bigint) =>
    (
      signature: PoolCall["signatures"][number],
    ): Promise<Result<SignatureObservation, ChainReadError>> =>
      Result.gen(async function* () {
        const chainKeyHash = yield* Result.await(
          readChain(`Cannot read the key hash of node ${signature.node}.`, () =>
            client.readContract({
              address: verifier,
              abi: COMMITTEE_VERIFIER_ABI,
              functionName: "keyHash",
              args: [signature.node],
              blockNumber,
            }),
          ),
        );
        const output = yield* Result.await(
          readChain(`Cannot call the ML-DSA-65 precompile for node ${signature.node}.`, () =>
            client.call({
              to: ML_DSA_65_PRECOMPILE,
              data: precompileInput(signature, digest),
              blockNumber,
            }),
          ),
        );
        return Result.ok({ signature, chainKeyHash, precompileOutput: output.data ?? "0x" });
      });

  const committeeObservations = (
    transaction: ResultTransaction,
    call: PoolCall,
    digest: Hex,
  ): Promise<Result<CommitteeObservations, ChainReadError>> =>
    Result.gen(async function* () {
      const blockNumber = transaction.blockNumber;
      const committeeVerifier = yield* Result.await(
        readChain(`Cannot read proofVerifier() of the Pool ${transaction.pool}.`, () =>
          client.readContract({
            address: transaction.pool,
            abi: POOL_READ_ABI,
            functionName: "proofVerifier",
            blockNumber,
          }),
        ),
      );
      const poolDigest = yield* Result.await(
        readChain(`Cannot read resultDigest of the Pool ${transaction.pool}.`, () =>
          client.readContract({
            address: transaction.pool,
            abi: POOL_RESULT_ABI,
            functionName: "resultDigest",
            args: [RESULT_KIND_CODE[call.kind], call.result],
            blockNumber,
          }),
        ),
      );
      const signatures = yield* Result.await(
        Promise.all(
          call.signatures.map(observeSignature(committeeVerifier, digest, blockNumber)),
        ).then((results) => Result.all(results)),
      );
      const committeeVerifierAccepts = yield* Result.await(
        verifierAccepts(committeeVerifier, digest, call, blockNumber),
      );
      return Result.ok({ poolDigest, committeeVerifier, signatures, committeeVerifierAccepts });
    });

  const readLogs = async (
    pool: Address,
    ranges: ReadonlyArray<{ readonly from: bigint; readonly to: bigint }>,
  ): Promise<Result<ReadonlyArray<RawPoolLog>, ChainReadError>> => {
    const logs: Array<RawPoolLog> = [];
    for (const range of ranges) {
      const page = await readChain(
        `Cannot read the Pool logs of blocks ${range.from} to ${range.to}.`,
        () =>
          client.getLogs({
            address: pool,
            events: POOL_NOTE_EVENTS,
            fromBlock: range.from,
            toBlock: range.to,
          }),
      );
      if (page.isErr()) {
        return Result.err(page.error);
      }
      logs.push(...page.value.flatMap(toRawLog));
    }
    return Result.ok(logs);
  };

  const poolHistory = (range: PoolLogRange): Promise<Result<PoolHistory, ChainReadError>> =>
    Result.gen(async function* () {
      const chainId = yield* Result.await(
        readChain("Cannot read the chain ID from the RPC.", () => client.getChainId()),
      );
      const toBlock =
        range.toBlock ??
        (yield* Result.await(
          readChain("Cannot read the latest block number.", () => client.getBlockNumber()),
        ));
      const logs = yield* Result.await(
        readLogs(range.pool, blockRanges(range.fromBlock, toBlock, range.logRange)),
      );
      const currentRoot = yield* Result.await(
        readChain(`Cannot read currentRoot() of the Pool ${range.pool}.`, () =>
          client.readContract({
            address: range.pool,
            abi: POOL_READ_ABI,
            functionName: "currentRoot",
            blockNumber: toBlock,
          }),
        ),
      );
      return Result.ok({ chainId: BigInt(chainId), toBlock, logs, currentRoot });
    });

  return { resultTransaction, committeeObservations, poolHistory };
};
