import { ShrinkeeApiError, ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

try {
  await client.optimize({ file: "photo.jpg", format: "webp" });
} catch (error) {
  if (!(error instanceof ShrinkeeApiError)) throw error;

  if (error.status === 402) {
    console.error("Check the API plan and the card: https://shrinkee.com/dashboard/billing");
  } else {
    console.error(`${error.status} ${error.code}: ${error.message} (request ${error.requestId})`);
  }
}
