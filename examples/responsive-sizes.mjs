import { writeFile } from "node:fs/promises";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

for (const width of [400, 800, 1600]) {
  const result = await client.resize({ file: "photo.jpg", width, format: "webp" });
  await writeFile(`photo-${width}.webp`, result.bytes);
}
