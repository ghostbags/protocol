export const LOG_BLOCK_RANGE = 100n;
const PARALLEL_RANGES = 10;

export type BlockRange = { readonly fromBlock: bigint; readonly toBlock: bigint };

export const blockRanges = (fromBlock: bigint, toBlock: bigint): ReadonlyArray<BlockRange> =>
  toBlock < fromBlock
    ? []
    : Array.from(
        { length: Number((toBlock - fromBlock) / LOG_BLOCK_RANGE) + 1 },
        (_, at): BlockRange => {
          const start = fromBlock + BigInt(at) * LOG_BLOCK_RANGE;
          const end = start + LOG_BLOCK_RANGE - 1n;
          return { fromBlock: start, toBlock: end < toBlock ? end : toBlock };
        },
      );

export const readInRanges = async <Item>(
  readRange: (range: BlockRange) => Promise<ReadonlyArray<Item>>,
  ranges: ReadonlyArray<BlockRange>,
): Promise<ReadonlyArray<Item>> => {
  const items: Array<Item> = [];
  for (let at = 0; at < ranges.length; at += PARALLEL_RANGES) {
    const batch = await Promise.all(ranges.slice(at, at + PARALLEL_RANGES).map(readRange));
    items.push(...batch.flat());
  }
  return items;
};
