import { writeFile } from "node:fs/promises";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

const result = await client.optimize({ file: "logo.png" });
if (result.originalKept) {
  console.log("Already as small as it gets, not billed");
} else {
  await writeFile("logo.png", result.bytes);
}
