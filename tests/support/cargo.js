import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const ONE_TEST = "printf '%s\\n' 'running 1 test' 'test cart::adds ... ok' '' 'test result: ok. 1 passed; 0 failed; 0 ignored'";

/**
 * Tests that pass, fail and are skipped, in nested groups. Before the failures it waits as long as the project has a file `paused`.
 * Run alone, the failed one passes.
 */
export const MIXED_TESTS = `case "$*" in *--exact*)
    printf '%s\\n' 'running 1 test' 'test cart::sum::rounds ... ok' '' 'test result: ok. 1 passed; 0 failed; 0 ignored'
    exit 0 ;;
  esac
  cat <<'END'
running 5 tests
test cart::adds ... ok
test cart::sum::converts ... ignored
test cart::sum::rounds ... FAILED
test ko\u0161\u00edk::p\u0159id\u00e1_\u72ac ... ok
test stock::counts ... ok
END
  while [ -e paused ]; do sleep 0.1; done
  cat <<'END'

failures:

---- cart::sum::rounds stdout ----

thread 'cart::sum::rounds' panicked at src/cart.rs:41:9:
assertion failed: the sum is not rounded

failures:
    cart::sum::rounds

test result: FAILED. 3 passed; 1 failed; 1 ignored
END
  exit 101`;

/**
 * 40 tests that all fail, more than a window has room for. They are numbered from 21, so that no number starts another one.
 *
 * @param {string} word  In each failure's message.
 */
export function manyFailures(word) {
  const numbers = Array.from({ length: 40 }, (_, at) => String(at + 21));
  const lines = [
    "running 40 tests",
    ...numbers.map((number) => `test many::t${number} ... FAILED`),
    "",
    "failures:",
    ...numbers.flatMap((number) => [
      "",
      `---- many::t${number} stdout ----`,
      "",
      `thread 'many::t${number}' panicked at src/many.rs:${number}:5:`,
      `${word} ${number} is wrong`,
    ]),
    "",
    "test result: FAILED. 0 passed; 40 failed; 0 ignored",
  ];
  return `cat <<'END'
${lines.join("\n")}
END
  exit 101`;
}

/**
 * A Rust project whose only target is `cargo test`, and a stand-in for `cargo` that compiles nothing. Each folder has its own.
 *
 * @param {string} bin  The first folder on the PATH of the test's collie.
 * @param {string} folder
 * @param {{ build?: string, tests?: string }} commands  For the shell: what compiling the tests does, and running them.
 */
export async function fakeCargo(bin, folder, { build = "", tests = ONE_TEST } = {}) {
  const metadata = JSON.stringify({ workspace_root: folder, target_directory: join(folder, "target"), packages: [] });
  const cargo = `#!/bin/sh
case "$*" in
  metadata*) echo '${metadata}' ;;
  *--no-run*) ${build} ;;
  test*) ${tests} ;;
  *) exit 1 ;;
esac
`;
  await mkdir(join(folder, "target"), { recursive: true });
  await writeFile(join(folder, "target/cargo"), cargo, { mode: 0o755 });
  await writeFile(join(bin, "cargo"), '#!/bin/sh\nexec ./target/cargo "$@"\n', { mode: 0o755 });
  await writeFile(join(folder, "Cargo.toml"), "[workspace]\n");
}
