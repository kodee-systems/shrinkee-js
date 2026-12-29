import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

await client.optimize({ file: "photo.jpg", format: "webp", idempotencyKey: "product-1042-main" });
