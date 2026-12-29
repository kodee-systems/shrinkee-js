import { readFile } from "node:fs/promises";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

const input = await readFile("photo.jpg"); // or a Blob or an ArrayBuffer
const result = await client.optimize({ file: input, format: "webp" });

const { bytes, contentType } = result; // a Uint8Array and "image/webp"

console.log(bytes.length, contentType);
