import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as sdk from "../src/index";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

describe("npm README", () => {
  it("imports only names the package exports", () => {
    const names = new Set<string>();
    const pattern = /import\s*\{([^}]+)\}\s*from\s*["']@shrinkee\/sdk["']/g;
    for (const match of readme.matchAll(pattern)) {
      for (const part of match[1].split(",")) {
        const name = part
          .trim()
          .split(/\s+as\s+/)[0]
          ?.trim();
        if (name) names.add(name);
      }
    }
    expect(names.size).toBeGreaterThan(0);
    for (const name of names) {
      expect(name in sdk, name).toBe(true);
    }
  });
});
