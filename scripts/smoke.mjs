/**
 * Real-key smoke. Not part of the unit tests.
 *
 *   set SHRINKEE_API_KEY=...
 *   node scripts/smoke.mjs
 */
import { copyFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ShrinkeeClient } from "../dist/index.js";

// Every step asks for a PNG, whose width and height stand at a fixed place.
function printImage(label, result) {
  const bytes = Buffer.from(result.bytes);
  const size = `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
  console.log(`${label} ${size} ${bytes.length} bytes ${result.contentType}`);
}

const key = (process.env.SHRINKEE_API_KEY ?? "").trim();
if (!key) {
  console.error("SHRINKEE_API_KEY is not set");
  process.exit(1);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = path.join(root, "fixtures", "sample-400x300.png");
const client = new ShrinkeeClient({ apiKey: key });

try {
  const identity = await client.whoami();
  console.log(`whoami workspace=${identity.workspaceName}`);
  printImage("optimize", await client.optimize({ file: fixture, format: "png", quality: 75 }));
  printImage(
    "resize",
    await client.resize({
      file: fixture,
      width: 200,
      height: 150,
      resizeMode: "fit",
      format: "png",
    }),
  );
  const dir = await mkdtemp(path.join(tmpdir(), "shrinkee-smoke-"));
  const files = [];
  for (const name of ["a.png", "b.png", "c.png"]) {
    const dest = path.join(dir, name);
    await copyFile(fixture, dest);
    files.push(dest);
  }
  for await (const item of client.processMany(files, {
    operation: "optimize",
    params: { format: "png", quality: 75 },
  })) {
    if (!item.ok) throw item.error;
    printImage(`processMany ${path.basename(item.id)}`, item.result);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
