import { writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * A Rust project whose only target is `cargo test`, and a stand-in for `cargo` that compiles nothing.
 *
 * @param {string} bin  The first folder on the PATH of the test's collie.
 * @param {string} folder
 */
export async function fakeCargo(bin, folder) {
  const metadata = JSON.stringify({ workspace_root: folder, target_directory: join(folder, "target"), packages: [] });
  const cargo = `#!/bin/sh
case "$*" in
  metadata*) echo '${metadata}' ;;
  *--no-run*) ;;
  test*) printf '%s\\n' 'running 1 test' 'test cart::adds ... ok' '' 'test result: ok. 1 passed; 0 failed; 0 ignored' ;;
  *) exit 1 ;;
esac
`;
  await writeFile(join(bin, "cargo"), cargo, { mode: 0o755 });
  await writeFile(join(folder, "Cargo.toml"), "[workspace]\n");
}
