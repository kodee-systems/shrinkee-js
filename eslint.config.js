import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "coverage/"] },
  js.configs.recommended,
  tseslint.configs.recommended,
  { languageOptions: { globals: globals.node } },
  { files: ["examples/browser-upload.js"], languageOptions: { globals: globals.browser } },
  prettier,
  { rules: { curly: ["error", "multi-line"] } },
);
