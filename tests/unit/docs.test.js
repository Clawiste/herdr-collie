import { expect, test } from "bun:test";
import { COMMANDS, HELP } from "../../mods/collie/core/commands.js";
import { PROTOCOL } from "../../mods/collie/core/protocol.js";

const ROOT = new URL("../../", import.meta.url);

/** @param {string} path */
function read(path) {
  return Bun.file(new URL(path, ROOT)).text();
}

const KEYS = await read("docs/keys.md");

/**
 * @param {string} text  A table's cell.
 * @returns {string[]}  What stands in backticks in it, or else the cell itself.
 */
function keysIn(text) {
  const marked = [...text.matchAll(/`([^`]+)`/g)].map(([, key = ""]) => key);
  return marked.length > 0 ? marked : [text.trim()];
}

/** The rows below the table's head with these words. @param {string} head */
function table(head) {
  const [, rows = ""] = new RegExp(`^\\| ${head}.*\\n\\| -.*\\n((?:\\|.*\\n)+)`, "m").exec(KEYS) ?? [];
  expect(rows).not.toBe("");
  return rows
    .trimEnd()
    .split("\n")
    .map((row) => row.split("|").slice(1, -1));
}

test("docs/keys.md lists every command with its keys, and no other", () => {
  const listed = table("Command").map(([command = "", keys = ""]) => ({ name: keysIn(command)[0] ?? "", keys: keysIn(keys) }));
  /** @param {{ name: string }} a  @param {{ name: string }} b */
  const byName = (a, b) => a.name.localeCompare(b.name);
  expect(listed.sort(byName)).toEqual(COMMANDS.map(({ name, keys }) => ({ name: `collie.${name}`, keys: [...keys] })).sort(byName));
});

test("docs/keys.md lists the keys of an open list or question as the help screen does", () => {
  const listed = table("Key  .*Does  .*").map(([keys = "", does = ""]) => ({ keys: keysIn(keys), words: does.trim() }));
  const help = HELP.find(({ place }) => place === "lists, prompts")?.keys.map(({ keys, words }) => ({ keys: [...keys], words }));
  expect(listed).toEqual(help ?? []);
});

test("docs/keys.md has the keys that work everywhere as keys.json has them, with their lines", async () => {
  /** @type {unknown} */
  const given = JSON.parse(await read("keys.json"));
  const own = /** @type {{ global: Record<string, string> }} */ (given);
  const [example = ""] = /\{\n {2}"global"[^]*?\n\}\n/.exec(KEYS) ?? [];
  expect(JSON.parse(example)).toEqual(own);
  const [, section = ""] = KEYS.split("## Keys that work everywhere\n");
  const listed = [...section.matchAll(/^\| `([^`]+)` +\|/gm)].map(([, key = ""]) => key);
  expect(listed).toEqual(Object.keys(own.global));
});

test("every command that a page names is one the panel knows", async () => {
  const pages = ["README.md", "RECIPE.md", "CHANGELOG.md", ...new Bun.Glob("docs/*.md").scanSync({ cwd: ROOT.pathname })];
  const text = (await Promise.all(pages.map(read))).join("\n");
  const named = [...text.matchAll(/(?<![\w/-])collie\.([a-z][\w-]*)/g)].map(([, name = ""]) => name);
  expect(named.filter((name) => name !== "toml" && COMMANDS.every((command) => command.name !== name))).toEqual([]);
});

test("docs/versions.md names the versions that the types, the CI and the protocol have", async () => {
  const [, app] = /"v([\d.]+)"/.exec(await read("scripts/fetch-app-types.js")) ?? [];
  const [, collie] = /COLLIE_VERSION: ([\d.]+)/.exec(await read(".github/workflows/ci.yml")) ?? [];
  const versions = await read("docs/versions.md");
  expect(versions).toContain(`Herdr app ${String(app)} `);
  expect(versions).toContain(`collie ${String(collie)}, `);
  expect(versions).toContain(`protocol ${String(PROTOCOL)}.`);
  expect(await read("README.md")).toContain(`(https://github.com/Clawiste/collie#install) ${String(collie)} or later`);
});
