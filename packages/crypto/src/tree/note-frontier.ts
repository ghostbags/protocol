import type { Result } from "better-result";
import type { CryptoNotLoadedError } from "../bag/open-bag.ts";
import {
  checkLeaves,
  checkRoom,
  compress,
  computeEmptySubtrees,
  EMPTY_LEAF,
  NOTE_TREE_DEPTH,
  withLibrary,
} from "./note-tree.ts";
import type { AppendLeavesError } from "./note-tree.ts";

export type NoteFrontier = {
  readonly size: number;
  readonly nodes: ReadonlyArray<string>;
};

export const EMPTY_NOTE_FRONTIER: NoteFrontier = {
  size: 0,
  nodes: Array.from({ length: NOTE_TREE_DEPTH }, () => EMPTY_LEAF),
};

const isLeftFilled = (size: number, height: number): boolean =>
  Math.floor(size / 2 ** height) % 2 === 1;

const appendOne = (frontier: NoteFrontier, leaf: string): NoteFrontier => {
  const nodes = [...frontier.nodes];
  let node = leaf;
  for (let height = 0; height < NOTE_TREE_DEPTH; height += 1) {
    if (!isLeftFilled(frontier.size, height)) {
      nodes[height] = node;
      break;
    }
    node = compress(nodes[height] ?? EMPTY_LEAF, node);
  }
  return { size: frontier.size + 1, nodes };
};

const computeRoot = (frontier: NoteFrontier): string => {
  const empty = computeEmptySubtrees();
  let node = EMPTY_LEAF;
  for (let height = 0; height < NOTE_TREE_DEPTH; height += 1) {
    node = isLeftFilled(frontier.size, height)
      ? compress(frontier.nodes[height] ?? EMPTY_LEAF, node)
      : compress(node, empty[height] ?? EMPTY_LEAF);
  }
  return node;
};

export const appendToFrontier = (
  frontier: NoteFrontier,
  leaves: ReadonlyArray<string>,
): Result<NoteFrontier, AppendLeavesError> =>
  checkRoom(frontier, leaves.length)
    .andThen(() => checkLeaves(leaves))
    .andThen((checked) => withLibrary(() => checked.reduce(appendOne, frontier)));

export const frontierRoot = (frontier: NoteFrontier): Result<string, CryptoNotLoadedError> =>
  withLibrary(() => computeRoot(frontier));
