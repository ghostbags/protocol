import { parseAbi, parseEventLogs } from "viem";
import type { Hex, Log } from "viem";

export const POOL_NOTE_EVENTS = parseAbi([
  "struct ShieldQuote { uint32 asset; uint16 protocolFeeBps; uint16 appFeeBps; uint256 protocolFee; uint256 appFee; uint256 netAmount; }",
  "event ShieldQueued(uint256 indexed shieldId, address indexed depositor, address indexed token, uint256 amount, uint256 appId, ShieldQuote quote, bytes hiddenOwner, bytes memo)",
  "event ShieldCommitted(uint256 indexed shieldId, uint256 leafIndex)",
  "event NotesCommitted(uint256 indexed firstLeafIndex, bytes[] commitments, bytes[] memos, bytes newRoot)",
]);

export type RawPoolLog = {
  readonly address: Hex;
  readonly topics: ReadonlyArray<Hex>;
  readonly data: Hex;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
  readonly logIndex: number;
};

export type QueuedShield = {
  readonly shieldId: bigint;
  readonly asset: number;
  readonly netAmount: bigint;
  readonly hiddenOwner: Hex;
  readonly memo: Hex;
  readonly transactionHash: Hex;
};

export type CommittedShield = {
  readonly shieldId: bigint;
  readonly leafIndex: bigint;
  readonly transactionHash: Hex;
};

export type CommittedNotes = {
  readonly firstLeafIndex: bigint;
  readonly commitments: ReadonlyArray<Hex>;
  readonly memos: ReadonlyArray<Hex>;
  readonly newRoot: Hex;
  readonly blockNumber: bigint;
  readonly transactionHash: Hex;
};

export type PoolLogs = {
  readonly queued: ReadonlyArray<QueuedShield>;
  readonly committed: ReadonlyArray<CommittedShield>;
  readonly notes: ReadonlyArray<CommittedNotes>;
};

const topicsOf = (topics: ReadonlyArray<Hex>): [Hex, ...Array<Hex>] | [] => {
  const [first, ...rest] = topics;
  return first === undefined ? [] : [first, ...rest];
};

const asLog = (log: RawPoolLog): Log => ({
  address: log.address,
  topics: topicsOf(log.topics),
  data: log.data,
  blockNumber: log.blockNumber,
  transactionHash: log.transactionHash,
  logIndex: log.logIndex,
  blockHash: null,
  transactionIndex: null,
  removed: false,
});

const compareLogs = (left: RawPoolLog, right: RawPoolLog): number => {
  if (left.blockNumber === right.blockNumber) {
    return left.logIndex - right.logIndex;
  }
  return left.blockNumber < right.blockNumber ? -1 : 1;
};

const inChainOrder = (logs: ReadonlyArray<RawPoolLog>): ReadonlyArray<RawPoolLog> =>
  logs.toSorted(compareLogs);

export const decodePoolLogs = (logs: ReadonlyArray<RawPoolLog>): PoolLogs => {
  const events = parseEventLogs({
    abi: POOL_NOTE_EVENTS,
    logs: inChainOrder(logs).map(asLog),
  });
  return {
    queued: events.flatMap((event) =>
      event.eventName === "ShieldQueued"
        ? [
            {
              shieldId: event.args.shieldId,
              asset: event.args.quote.asset,
              netAmount: event.args.quote.netAmount,
              hiddenOwner: event.args.hiddenOwner,
              memo: event.args.memo,
              transactionHash: event.transactionHash,
            },
          ]
        : [],
    ),
    committed: events.flatMap((event) =>
      event.eventName === "ShieldCommitted"
        ? [
            {
              shieldId: event.args.shieldId,
              leafIndex: event.args.leafIndex,
              transactionHash: event.transactionHash,
            },
          ]
        : [],
    ),
    notes: events.flatMap((event) =>
      event.eventName === "NotesCommitted"
        ? [
            {
              firstLeafIndex: event.args.firstLeafIndex,
              commitments: event.args.commitments,
              memos: event.args.memos,
              newRoot: event.args.newRoot,
              blockNumber: event.blockNumber,
              transactionHash: event.transactionHash,
            },
          ]
        : [],
    ),
  };
};
