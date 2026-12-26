import { expect, test } from "bun:test";
import { openInEditor } from "../../mods/collie/flows/editor.js";

/** @typedef {{ code: number, stdout?: string, stderr?: string } | string} Answer  A text: it cannot be run. */

const AT = { root: "/code/my app", path: "src/a b.rs", line: 7 };
const NO_EDITOR = { "printenv EDITOR": { code: 1 }, "printenv SHELL": { code: 0, stdout: "/bin/zsh\n" } };

/**
 * Opens AT, or a part of it changed, with programs that answer as told.
 *
 * @param {Record<string, Answer>} answers  By program, or by program and first argument.
 * @param {Partial<typeof AT>} different
 * @param {string | null} machine
 */
async function opening(answers, different = {}, machine = null) {
  /** @type {unknown[][]} */
  const ran = [];
  /** @type {(number | undefined)[]} */
  const limits = [];
  /** @type {unknown[][]} */
  const splits = [];
  const places = new Set();
  const host = /** @type {import("../../mods/collie/flows/host.js").FlowHost} */ (
    /** @type {unknown} */ ({
      /** @param {string} program @param {string[]} args @param {{ on: string | null, cwd?: string, timeout?: number }} options */
      exec: (program, args, { on, cwd, timeout }) => {
        places.add(on);
        ran.push([program, ...args, ...(cwd === undefined ? [] : [`in ${cwd}`])]);
        limits.push(timeout);
        const answer = answers[`${program} ${args[0] ?? ""}`] ?? answers[program] ?? { code: 0 };
        return Promise.resolve(
          typeof answer === "string" ? { kind: "not-run", text: answer } : { kind: "exited", stdout: "", stderr: "", ...answer },
        );
      },
    })
  );
  const said = await openInEditor(host, machine, { ...AT, ...different }, (argv, folder) => {
    splits.push([argv, folder]);
    return null;
  });
  return { said, ran, limits, splits, places: [...places] };
}

/** @param {string} editor */
function exporting(editor) {
  return { "printenv EDITOR": { code: 0, stdout: `${editor}\n` } };
}

test("the editor, its options, the line and the path are arguments of their own", async () => {
  const { said, ran, splits } = await opening(exporting("  nvim  -p --clean"));
  expect(said).toBeNull();
  expect(ran).toEqual([
    ["printenv", "EDITOR"],
    ["which", "nvim", "in /code/my app"],
  ]);
  expect(splits).toEqual([[["nvim", "-p", "--clean", "+7", "src/a b.rs"], "/code/my app"]]);
});

/** @type {[string, (path: string) => string[]][]} */
const FORMS = [
  ["code -w", (path) => ["code", "-w", "--goto", `${path}:7`]],
  ["cursor", (path) => ["cursor", "--goto", `${path}:7`]],
  ["codium", (path) => ["codium", "--goto", `${path}:7`]],
  ["zed", (path) => ["zed", `${path}:7`]],
  ["/usr/local/bin/subl", (path) => ["/usr/local/bin/subl", `${path}:7`]],
  ["hx", (path) => ["hx", `${path}:7`]],
  ["vim", (path) => ["vim", "+7", path]],
];

test.each(FORMS)("%s goes to the line in its own way, and takes no path for an option", async (editor, argv) => {
  for (const [path, named] of /** @type {const} */ ([
    ["src/a b.rs", "src/a b.rs"],
    ["-rf.rs", "./-rf.rs"],
    ["+9.rs", "./+9.rs"],
  ])) {
    const { splits } = await opening(exporting(editor), { path });
    expect(splits).toEqual([[argv(named), AT.root]]);
  }
});

test("what the app does not know, the person's shell is asked, whatever else it prints", async () => {
  const stdout = "Last login: today\n<collie-editor>old</collie-editor>\nvim\n<collie-editor>hx --log a</collie-editor>\nbye\n";
  for (const printenv of [{ code: 1 }, { code: 0, stdout: "\n" }]) {
    const { ran, limits, splits } = await opening({ ...NO_EDITOR, "printenv EDITOR": printenv, "/bin/zsh": { code: 1, stdout } });
    expect(ran[2]?.slice(0, 4)).toEqual(["/bin/zsh", "-l", "-i", "-c"]);
    expect(ran[2]).toHaveLength(5);
    expect(limits[2]).toBe(3000);
    expect(splits).toEqual([[["hx", "--log", "a", "src/a b.rs:7"], AT.root]]);
  }
});

/** @type {[string, Record<string, Answer>][]} */
const SHELLS = [
  ["a shell that hangs", { ...NO_EDITOR, "/bin/zsh": "it took too long" }],
  ["a shell without one", { ...NO_EDITOR, "/bin/zsh": { code: 0, stdout: "\n<collie-editor></collie-editor>\n" } }],
  ["a noisy shell that fails", { ...NO_EDITOR, "/bin/zsh": { code: 1, stdout: "vim\n" } }],
  ["no shell", { ...NO_EDITOR, "printenv SHELL": { code: 1 } }],
];

test.each(SHELLS)("with %s macOS opens the file, and the panel says the line", async (_what, answers) => {
  const { said, ran, splits } = await opening({ ...answers, test: { code: 1 } });
  expect(ran.slice(-2)).toEqual([
    ["test", "-x", "/code/my app/src/a b.rs"],
    ["open", "/code/my app/src/a b.rs"],
  ]);
  expect([said, splits]).toEqual(["src/a b.rs:7", []]);
});

test("a file that can be run, or may be, is opened as text", async () => {
  for (const tried of [{ code: 0 }, "it did not start"]) {
    const { ran } = await opening({ ...NO_EDITOR, test: tried });
    expect(ran.at(-1)).toEqual(["open", "-t", "/code/my app/src/a b.rs"]);
  }
});

test("what cannot start says so", async () => {
  const { said: missing, splits } = await opening({ ...exporting("vmi"), which: { code: 1 } });
  expect([missing, splits]).toEqual(["vmi: no such program", []]);
  const { said: refused } = await opening({ ...NO_EDITOR, open: { code: 1, stderr: "No application knows how to open it\n" } });
  expect(refused).toBe("couldn't open src/a b.rs: No application knows how to open it");
  const { said: gone } = await opening({ ...NO_EDITOR, open: "it did not start" });
  expect(gone).toBe("couldn't open src/a b.rs: it did not start");
});

test("on another machine, the editor is looked for there, and without one nothing opens", async () => {
  const asked = await opening(
    {
      "printenv EDITOR": { code: 1 },
      "printenv SHELL": { code: 0, stdout: "/bin/zsh\n" },
      "/bin/zsh": { code: 0, stdout: "<collie-editor>vim</collie-editor>\n" },
    },
    {},
    "mini",
  );
  expect(asked.places).toEqual(["mini"]);
  expect(asked.splits).toEqual([[["vim", "+7", "src/a b.rs"], "/code/my app"]]);
  const { said, ran, places } = await opening(NO_EDITOR, {}, "mini");
  expect(said).toBe("can't open src/a b.rs from here: $EDITOR is not set on mini");
  expect(places).toEqual(["mini"]);
  expect(ran.map(([program]) => program)).not.toContain("open");
});
