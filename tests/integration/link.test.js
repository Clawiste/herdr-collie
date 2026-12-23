import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { startDaemon } from "../../mods/collie/flows/link.js";
import { scratchCollie } from "../support/collie.js";

const SLOW_MS = 60_000;

test(
  "the panel leaves a running daemon alone, and learns its state folder",
  async () => {
    const collie = await scratchCollie("link");
    try {
      const { ino } = await stat(join(collie.state, "collie.sock"));
      expect(await startDaemon(collie.host, null)).toEqual({ ok: true, value: collie.state });
      expect((await stat(join(collie.state, "collie.sock"))).ino).toBe(ino);
    } finally {
      await collie.end();
    }
  },
  SLOW_MS,
);
