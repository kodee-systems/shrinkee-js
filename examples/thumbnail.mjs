import { writeFile } from "node:fs/promises";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

const result = await client.resize({ file: "photo.jpg", width: 400, height: 400, format: "webp" });
await writeFile("thumb.webp", result.bytes);
