import { writeFile } from "node:fs/promises";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

const result = await client.optimize({
  file: "photo.jpg",
  format: "webp",
  signal: AbortSignal.timeout(20_000), // the whole call, retries included
});

await writeFile("photo.webp", result.bytes);
