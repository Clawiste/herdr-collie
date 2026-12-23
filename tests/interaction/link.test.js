import { expect, test } from "bun:test";
import { startDaemon } from "../../mods/collie/flows/link.js";

/**
 * @param {import("../../mods/collie/flows/host.js").ExecOutcome} outcome
 * @returns {Pick<import("../../mods/collie/flows/host.js").FlowHost, "exec">}
 */
function answering(outcome) {
  return { exec: () => Promise.resolve(outcome) };
}

test("env's 127 means collie is not installed", async () => {
  const host = answering({ kind: "exited", code: 127, stdout: "", stderr: "env: collie: No such file or directory" });
  expect(await startDaemon(host, null)).toEqual({ ok: false, error: { kind: "not-installed" } });
});

test("a daemon that does not start gives collie's own words", async () => {
  const error = { error: { code: "error", message: 'cannot open "/state": Permission denied (os error 13)' } };
  const warning = { warning: "the daemon is an older build" };
  const host = answering({ kind: "exited", code: 1, stdout: "", stderr: `${JSON.stringify(error)}\n${JSON.stringify(warning)}\n` });
  expect(await startDaemon(host, null)).toEqual({ ok: false, error: { kind: "failed", reason: error.error.message } });
});

test("a failure without collie's JSON error gives the text as it is", async () => {
  const host = answering({ kind: "exited", code: 126, stdout: "", stderr: "env: collie: Permission denied\n" });
  expect(await startDaemon(host, null)).toEqual({ ok: false, error: { kind: "failed", reason: "env: collie: Permission denied" } });
});

test.each(['{"error":{"code":"error","mess', '{"error":"no space left"}'])(
  "%s is no error of collie's, so it is given as it is",
  async (stderr) => {
    const host = answering({ kind: "exited", code: 1, stdout: "", stderr });
    expect(await startDaemon(host, null)).toEqual({ ok: false, error: { kind: "failed", reason: stderr } });
  },
);

test("a call that never ran gives the app's own words", async () => {
  const host = answering({ kind: "not-run", reason: "timeout", text: "timed out after 30000 ms" });
  expect(await startDaemon(host, null)).toEqual({ ok: false, error: { kind: "failed", reason: "timed out after 30000 ms" } });
});

test("an answer without a socket is a failure", async () => {
  const host = answering({ kind: "exited", code: 0, stdout: '{"running":false}', stderr: "" });
  expect(await startDaemon(host, null)).toEqual({ ok: false, error: { kind: "failed", reason: '{"running":false}' } });
});
