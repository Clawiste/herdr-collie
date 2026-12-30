import { expect, test } from "bun:test";
import ts from "typescript";
import { withoutShell } from "../../mods/collie/core/actions.js";
import { noTargets } from "../../mods/collie/core/targets.js";
import { runTarget } from "../../mods/collie/flows/run.js";
import { AT, drawPanel, knowing } from "../support/panel.js";

/** @typedef {import("../../mods/collie/flows/link.js").Connection} Connection */

const MACHINE = "macmini";
const ROOT = new URL("../../", import.meta.url);
const PAGE = await Bun.file(new URL("docs/troubleshooting.md", ROOT)).text();

/** @type {{ [Kind in Exclude<Connection["kind"], "live" | "paused">]: Extract<Connection, { kind: Kind }>[] }} */
const HERE_OR_THERE = {
  connecting: [{ kind: "connecting", since: AT - 300 }],
  silent: [{ kind: "silent", lastMessageAt: AT }],
  gone: [{ kind: "gone", lastTryAt: AT }],
  retrying: [{ kind: "retrying", lastTryAt: AT, reason: "Collie doesn't answer: timed out" }],
  "not-installed": [{ kind: "not-installed" }],
  "not-started": [{ kind: "not-started", reason: "no space left" }],
  "port-off": [{ kind: "port-off" }],
  "wrong-protocol": [
    { kind: "wrong-protocol", daemon: 0 },
    { kind: "wrong-protocol", daemon: 2 },
  ],
  "refused-token": [{ kind: "refused-token" }],
  unreachable: [{ kind: "unreachable", machine: MACHINE, lastTryAt: AT, reason: "macmini is unreachable" }],
  "needs-login": [{ kind: "needs-login", machine: MACHINE }],
  "no-answer": [{ kind: "no-answer", machine: MACHINE, since: AT }],
  "not-found": [{ kind: "not-found", machine: MACHINE }],
  "too-old": [{ kind: "too-old", machine: MACHINE, version: "0.1.0" }],
};

/** @param {string} heading  @returns {string[]}  What each point of the section quotes, with the names and times of this test. */
function quoted(heading) {
  const section = PAGE.split(/^## /m).find((part) => part.startsWith(`${heading}\n`));
  expect(section).toBeDefined();
  return [...(section ?? "").matchAll(/^- \*\*"(.+?)"\*\*/gm)].map(([, title = ""]) =>
    title.replaceAll("`<machine>`", MACHINE).replaceAll("`<time>`", "14:02:11").replaceAll("`<reason>`", "timed out"),
  );
}

/**
 * @param {string} drawn
 * @returns {string[]}  The title of a state that fills the panel, which is its only large text.
 */
function titleOf(drawn) {
  return [...drawn.matchAll(/text_size\(15\) font_weight\(650\)\n\s*"(.+)"/g)].map(([, title = ""]) => title);
}

test("docs/troubleshooting.md has every state in which collie can't be read, and no other", () => {
  const connections = Object.values(HERE_OR_THERE).flat();
  /** @param {Connection} connection */
  const isThere = (connection) => "machine" in connection;
  const here = connections.filter((connection) => !isThere(connection)).flatMap((connection) => titleOf(drawPanel({ connection })));
  const there = connections.filter(isThere).flatMap((connection) => titleOf(drawPanel({ connection, machine: MACHINE })));
  expect(here).toHaveLength(10);
  const banner = "the daemon is an older build";
  expect(drawPanel({ ...knowing([]), outdated: true })).toContain(banner);
  expect(quoted("When collie can't be read").sort()).toEqual([...here, banner].sort());
  expect(quoted("On another machine").sort()).toEqual(there.sort());
});

/** Stands for what is only known when the code runs, such as a target's name. */
const HOLE = "<>";

/** Which argument of these calls the person reads: the text itself, or an object with a `title` or a `message`. */
const SAYING = new Map([
  ["fail", 0],
  ["say", 1],
  ["this.say", 0],
  ["this.report", 1],
  ["tell", 0],
  ["host.notify", 0],
]);

/** What says that all went well, and the frame around another message. */
const NEEDS_NO_HELP = [
  "starting <>",
  "started <>",
  "started <> (<> of its tests)",
  "stopped <>",
  "released <>",
  "released <>, stopped <>",
  "released <>, deleted the <>",
  "released <>, stopped <>, deleted the <>",
  "renewed <> for 2h",
  "opening\u2026",
  "opened <>",
  "opened DeviceHub on <>",
  "copied the record",
  "copied the selection",
  "nothing to copy",
  "choose simulator: <>",
];

const NOTHING = /^(?:not running$|(?:no|nothing|not run|loading|couldn't read)[ \u2026])/i;

/** @type {Map<string, ts.SourceFile>} */
const SOURCES = new Map();
for (const path of new Bun.Glob("mods/collie/**/*.js").scanSync({ cwd: ROOT.pathname })) {
  const code = await Bun.file(new URL(path, ROOT)).text();
  SOURCES.set(path, ts.createSourceFile(path, code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS));
}

/** @param {ts.Node} node @returns {ts.Node[]}  Itself and all below it. */
function allIn(node) {
  /** @type {ts.Node[]} */
  const found = [node];
  ts.forEachChild(node, (child) => {
    found.push(...allIn(child));
  });
  return found;
}

/** @param {string} text */
function withHoles(text) {
  return text.replaceAll(/`<[^>]+>`/g, HOLE).replaceAll(/(?:<>){2,}/g, HOLE);
}

/**
 * @param {ts.Node} scope
 * @param {string} name
 * @returns {ts.Node | undefined}  The function, or the value of the variable, that the scope itself declares under that name.
 */
function declaredIn(scope, name) {
  if (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isCaseOrDefaultClause(scope)) {
    return undefined;
  }
  for (const statement of scope.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
      return statement;
    }
    const variables = ts.isVariableStatement(statement) ? statement.declarationList.declarations : [];
    const variable = variables.find((each) => ts.isIdentifier(each.name) && each.name.text === name);
    if (variable !== undefined) {
      return variable.initializer;
    }
  }
  return undefined;
}

/** @param {ts.Identifier} name @returns {ts.Node | undefined}  What it stands for: declared around it, else in another file. */
function meaningOf(name) {
  for (let scope = name.parent; !ts.isSourceFile(scope); scope = scope.parent) {
    const meaning = declaredIn(scope, name.text);
    if (meaning !== undefined) {
      return meaning;
    }
  }
  return [name.getSourceFile(), ...SOURCES.values()].map((file) => declaredIn(file, name.text)).find((meaning) => meaning !== undefined);
}

/** @param {ts.Node} code  A function's body. @returns {string[]} */
function returnedBy(code) {
  if (ts.isReturnStatement(code)) {
    return textsOf(code.expression);
  }
  /** @type {string[]} */
  const texts = [];
  ts.forEachChild(code, (child) => {
    if (!ts.isFunctionLike(child)) {
      texts.push(...returnedBy(child));
    }
  });
  return texts;
}

/** @param {ts.Expression} part  Of a template. @returns {string[]} */
function filling(part) {
  if (ts.isConditionalExpression(part)) {
    return [...filling(part.whenTrue), ...filling(part.whenFalse)];
  }
  if (ts.isBinaryExpression(part) && part.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
    return [...filling(part.left), ...filling(part.right)];
  }
  const word = ts.isIdentifier(part) ? meaningOf(part) : part;
  return word !== undefined && (ts.isStringLiteralLike(word) || ts.isTemplateExpression(word)) ? textsOf(word) : [HOLE];
}

/**
 * @param {ts.Node | undefined} node
 * @returns {string[]}  Every text of the mod's own that the expression can stand for. None for one from outside, such as collie's error.
 */
function textsOf(node) {
  if (node === undefined) {
    return [];
  }
  if (ts.isStringLiteralLike(node)) {
    return [node.text];
  }
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans
      .reduce(
        (texts, { expression, literal }) => texts.flatMap((text) => filling(expression).map((part) => `${text}${part}${literal.text}`)),
        [node.head.text],
      )
      .map(withHoles);
  }
  if (ts.isConditionalExpression(node)) {
    return [...textsOf(node.whenTrue), ...textsOf(node.whenFalse)];
  }
  if (ts.isBinaryExpression(node)) {
    const isChoice = [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind);
    return isChoice ? [...textsOf(node.left), ...textsOf(node.right)] : [];
  }
  if (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node)) {
    return textsOf(node.expression);
  }
  if (ts.isIdentifier(node)) {
    return textsOf(meaningOf(node));
  }
  if (ts.isPropertyAccessExpression(node) && node.name.text === "why") {
    return textsOf(node.expression);
  }
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    const called = meaningOf(node.expression);
    if (called !== undefined && ts.isArrowFunction(called)) {
      return ts.isBlock(called.body) ? returnedBy(called.body) : textsOf(called.body);
    }
    return called !== undefined && ts.isFunctionDeclaration(called) && called.body !== undefined ? returnedBy(called.body) : [];
  }
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.flatMap((property) => {
      if (property.name === undefined || !["title", "message", "why"].includes(property.name.getText())) {
        return [];
      }
      return ts.isPropertyAssignment(property) ? textsOf(property.initializer) : textsOf(property.name);
    });
  }
  return [];
}

/** @param {string} text  Of the page. @returns {string[]} */
function namedIn(text) {
  return [...text.matchAll(/\*\*"(.+?)"\*\*/gs)].map(([, quote = ""]) => withHoles(quote.replaceAll(/\s+/g, " ")));
}

/** @param {string} heading */
function section(heading) {
  return PAGE.split(/^## /m).find((part) => part.startsWith(`${heading}\n`)) ?? "";
}

/** Texts that say why something did not happen, wherever the mod says them. */
const MESSAGES = [
  ...new Set(
    [...SOURCES.values()]
      .flatMap(allIn)
      .filter((node) => ts.isCallExpression(node))
      .flatMap((call) => {
        const place = SAYING.get(call.expression.getText());
        return place === undefined ? [] : textsOf(call.arguments[place]);
      })
      .filter((text) => /\p{L}/u.test(text) && !NEEDS_NO_HELP.includes(text)),
  ),
];

/** Texts that stand where a list, a log or an answer would be. Those in which collie can't be read have their own test. */
const EMPTY = [
  ...new Set(
    [...SOURCES]
      .filter(([path]) => /\/(?:core|ui)\//.test(path) && !path.endsWith("/ui/states.js"))
      .flatMap(([, file]) => allIn(file))
      .filter((node) => ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))
      .flatMap(textsOf)
      .filter((text) => NOTHING.test(text)),
  ),
];

test("docs/troubleshooting.md has every text that stands where there is nothing to show, and no other", () => {
  const mistake = noTargets("app", "collie.toml: expected a table", null).title;
  expect(EMPTY).toContain("No folder");
  expect(EMPTY).toContain("couldn't read the results: <>");
  expect(namedIn(section("When there is nothing to show")).sort()).toEqual([...EMPTY, mistake].sort());
});

test("docs/troubleshooting.md has every message that says why something did not happen, and no other", async () => {
  const stuck = await runTarget(
    {
      exec: (program) =>
        Promise.resolve({ kind: "exited", code: 1, stdout: program === "printenv" ? "/bin/zsh" : "", stderr: "\n<collie-shell stuck>\n" }),
    },
    null,
    { name: HOLE, dir: "/code/app", only: [] },
    false,
  );
  const ofShell = [
    stuck.ran.kind === "failed" ? stuck.ran.text.replace("zsh", HOLE) : "",
    withoutShell({ shell: HOLE, why: "late" }),
    withoutShell({ shell: HOLE, why: "ended" }),
    withoutShell({ why: "unasked" }),
  ];
  expect(MESSAGES).toContain("<> uses no simulator");
  expect(MESSAGES).toContain("can't open <> from here: $EDITOR is not set on <>");
  expect(MESSAGES).toContain("collie is not installed");
  expect(MESSAGES).toContain("couldn't start <>");
  const named = ["When it says that it can't", "When a key that works everywhere can't"].flatMap((heading) => namedIn(section(heading)));
  const startCutOff = "Herdr interrupted Collie: look whether <> started before you start it again";
  expect([...new Set(named)].sort()).toEqual([...MESSAGES, ...ofShell, startCutOff].sort());
});
