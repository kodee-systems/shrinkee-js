import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", browser: "src/browser.ts", cli: "src/cli/main.ts" },
  dts: {
    entry: { index: "src/index.ts", browser: "src/browser.ts" },
    // The declaration step of tsup sets `baseUrl` itself, which TypeScript 6 reports as deprecated.
    compilerOptions: { ignoreDeprecations: "6.0" },
  },
  format: ["esm"],
  target: "es2022",
  platform: "node",
  clean: true,
  splitting: false,
  treeshake: true,
});
