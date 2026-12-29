import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

const entries = await readdir("photos", { withFileTypes: true });
const files = entries.filter((entry) => entry.isFile()).map((entry) => path.join("photos", entry.name));
await mkdir("optimized", { recursive: true });

const run = client.processMany(
  files,
  { operation: "optimize", params: { format: "webp", quality: 80 } },
  { concurrency: 8 },
);

for await (const item of run) {
  if (item.ok) {
    await writeFile(path.join("optimized", `${path.parse(item.id).name}.webp`), item.result.bytes);
  } else {
    console.error(`${item.id}: ${item.error.code} ${item.error.message}`);
  }
}
