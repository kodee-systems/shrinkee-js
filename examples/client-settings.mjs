import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({
  apiKey: process.env.SHRINKEE_API_KEY,
  timeoutMs: 60_000, // one attempt, upload and download included
  maxRetries: 2, // extra attempts; without it processMany uses 5
});

console.log((await client.whoami()).workspaceName);
