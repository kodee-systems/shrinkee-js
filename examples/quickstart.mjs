import { stat, writeFile } from "node:fs/promises";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

const result = await client.optimize({ file: "photo.jpg", format: "webp" });
await writeFile("photo.webp", result.bytes);

const before = (await stat("photo.jpg")).size;
console.log(`photo.jpg ${before} bytes -> photo.webp ${result.bytes.length} bytes`);
