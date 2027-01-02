import { beforeAll, describe, expect, it } from "vite-plus/test";
import { decodePoolLogs, recomputeNotes } from "../src/index.ts";
import type { PoolLogs } from "../src/index.ts";
import { PRIVATE_SEND_POOL, SHIELD_POOL } from "./fixtures.ts";
import type { RecordedPool } from "./fixtures.ts";
import { loadLibrary } from "./proofs.ts";

const logsOf = (pool: RecordedPool): PoolLogs =>
  decodePoolLogs(
    pool.logs.map((log) => ({
      ...log,
      blockNumber: BigInt(log.blockNumber),
    })),
  );

describe("recomputeNotes", () => {
  beforeAll(loadLibrary);

  it("recomputes every shield commitment and every root of the shield pool from its logs", () => {
    const report = recomputeNotes({
      logs: logsOf(SHIELD_POOL),
      currentRoot: SHIELD_POOL.currentRoot,
    });

    expect(report.isOk()).toBe(true);
    if (report.isErr()) {
      return;
    }
    expect(report.value.results).toHaveLength(3);
    expect(report.value.results.every((result) => result.rootMatches)).toBe(true);
    expect(report.value.results.flatMap((result) => result.shields)).toHaveLength(3);
    expect(
      report.value.results.flatMap((result) => result.shields).every((shield) => shield.matches),
    ).toBe(true);
    expect(report.value.recomputedRoot).toBe(
      "0xcf9b7259ab7a016ff9451e6f17f1da36e2928113896b0955083bba608d607913d986443d8993114d39f4073109b1f80d",
    );
    expect(report.value.valid).toBe(true);
  });

  it("recomputes the roots after private sends, whose commitments it cannot open", () => {
    const report = recomputeNotes({
      logs: logsOf(PRIVATE_SEND_POOL),
      currentRoot: PRIVATE_SEND_POOL.currentRoot,
    });

    expect(report.isOk()).toBe(true);
    if (report.isErr()) {
      return;
    }
    expect(
      report.value.results.map((result) => [result.shields.length, result.otherLeaves]),
    ).toEqual([
      [1, 0],
      [1, 0],
      [0, 2],
      [0, 2],
      [0, 2],
    ]);
    expect(report.value.currentRootMatches).toBe(true);
    expect(report.value.valid).toBe(true);
  });

  it("finds a shield commitment that is not the commitment of the queued shield", () => {
    const logs = logsOf(SHIELD_POOL);
    const report = recomputeNotes({
      logs: {
        ...logs,
        queued: logs.queued.map((shield, at) =>
          at === 1 ? { ...shield, netAmount: shield.netAmount + 1n } : shield,
        ),
      },
      currentRoot: SHIELD_POOL.currentRoot,
    });

    expect(
      report.isOk() && report.value.results.map((result) => result.shields[0]?.matches),
    ).toEqual([true, false, true]);
    expect(report.isOk() && report.value.valid).toBe(false);
  });

  it("finds a new root that is not the root of the tree", () => {
    const logs = logsOf(SHIELD_POOL);
    const root = logs.notes[0]?.newRoot ?? "0x";
    const wrongRoot = `${root.slice(0, -1)}${root.endsWith("0") ? "1" : "0"}`;
    const report = recomputeNotes({
      logs: {
        ...logs,
        notes: logs.notes.map((notes, at) =>
          at === 0 ? { ...notes, newRoot: `0x${wrongRoot.slice(2)}` } : notes,
        ),
      },
      currentRoot: SHIELD_POOL.currentRoot,
    });

    expect(report.isOk() && report.value.results.map((result) => result.rootMatches)).toEqual([
      false,
      true,
      true,
    ]);
    expect(report.isOk() && report.value.valid).toBe(false);
  });

  it("finds a current root that is not the root of the logs", () => {
    const report = recomputeNotes({
      logs: logsOf(SHIELD_POOL),
      currentRoot: PRIVATE_SEND_POOL.currentRoot,
    });

    expect(report.isOk() && report.value.currentRootMatches).toBe(false);
    expect(report.isOk() && report.value.valid).toBe(false);
  });
});
