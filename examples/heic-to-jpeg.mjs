import { writeFile } from "node:fs/promises";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

const result = await client.optimize({ file: "IMG_0042.heic", format: "jpeg", quality: 80 });
await writeFile("IMG_0042.jpg", result.bytes);
