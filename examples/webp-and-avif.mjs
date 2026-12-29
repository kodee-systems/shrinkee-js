import { writeFile } from "node:fs/promises";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

for (const format of ["webp", "avif"]) {
  const result = await client.optimize({ file: "photo.jpg", format });
  await writeFile(`photo.${format}`, result.bytes);
}
