import comments from "@eslint-community/eslint-plugin-eslint-comments/configs";
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

/**
 * Keeps a layer of the mod to what AGENTS.md lets it import.
 *
 * @param {string} folder
 * @param {string[]} patterns
 * @returns {import("eslint").Linter.Config}
 */
function layer(folder, patterns) {
  return {
    files: [`mods/collie/${folder}/**/*.js`],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: patterns, message: "AGENTS.md, Layers: this layer may not import it." }] }],
    },
  };
}

const WIRING = ["herdr", "**/host.js", "**/main.js"];
const KIT = ["gpui-kit", "gpui-base"];

export default defineConfig(
  globalIgnores(["node_modules/", ".tmp/", "types/app/", "mods/collie/**/gpui-kit.d.ts"]),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  comments.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: "error", reportUnusedInlineConfigs: "error" },
    languageOptions: {
      parserOptions: { project: ["./tsconfig.mod.json", "./tsconfig.tools.json"], tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@eslint-community/eslint-comments/require-description": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      curly: "error",
      eqeqeq: "error",
      // tsc checks every file here and knows the globals of the app and of Bun; ESLint does not.
      "no-undef": "off",
    },
  },
  layer("core", [...WIRING, ...KIT, "net", "../flows/**", "../state/**", "../ui/**"]),
  layer("flows", [...WIRING, ...KIT, "net", "../state/**", "../ui/**"]),
  layer("state", [...WIRING, ...KIT, "net", "../ui/**"]),
  layer("ui", [...WIRING, "net", "../flows/**"]),
);
