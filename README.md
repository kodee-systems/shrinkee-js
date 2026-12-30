![Shrinkee](https://shrinkee.com/brand/readme-header-1280x320.png)

# Shrinkee JavaScript SDK

[![npm](https://img.shields.io/npm/v/@shrinkee/sdk)](https://www.npmjs.com/package/@shrinkee/sdk) [![CI](https://github.com/kodee-systems/shrinkee-js/actions/workflows/ci.yml/badge.svg)](https://github.com/kodee-systems/shrinkee-js/actions/workflows/ci.yml) [![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933)](https://nodejs.org) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/kodee-systems/shrinkee-js/blob/main/LICENSE)

Use the [Shrinkee](https://shrinkee.com) API from Node.js to compress, convert, and resize images. Send JPEG, PNG, WebP, AVIF, JPEG XL, HEIC, TIFF, or GIF. Get back an optimized JPEG, PNG, WebP, AVIF, or JPEG XL. Processing runs on Shrinkee's servers, so you don't have to run or scale it yourself.

- **No image libraries to install.** HEIC, AVIF, and JPEG XL work without native codecs on your machine.
- **No gain, no charge.** When the format and the dimensions stay the same and the image can't get smaller, you get the original back and it isn't billed.
- **Safe retries.** Server-busy responses and network errors are retried automatically, and the same job isn't billed twice.
- **Whole folders.** `processMany` processes up to 16 images at a time and yields each result as soon as it's ready.
- **No runtime dependencies.** The package uses the `fetch` built into Node.js.

Requires Node.js 20 or newer. Uses ES modules and includes TypeScript types.

## Quickstart

1. Create a key at [shrinkee.com/dashboard/api](https://shrinkee.com/dashboard/api). The key must belong to a workspace with an active API plan (see [Pricing](#pricing)).
2. Set the environment variable `SHRINKEE_API_KEY`: `export SHRINKEE_API_KEY="..."` on macOS and Linux, `$env:SHRINKEE_API_KEY = "..."` in PowerShell.
3. Install the package and put a `photo.jpg` in the project folder.

```bash
npm install @shrinkee/sdk
```

Save this as `quickstart.mjs` and run it with `node quickstart.mjs`:

```js
import { stat, writeFile } from "node:fs/promises";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });

const result = await client.optimize({ file: "photo.jpg", format: "webp" });
await writeFile("photo.webp", result.bytes);

const before = (await stat("photo.jpg")).size;
console.log(`photo.jpg ${before} bytes -> photo.webp ${result.bytes.length} bytes`);
```

It writes `photo.webp` and prints both sizes.

## Common tasks

These snippets use the `client` from the quickstart. Imports are omitted for brevity. Complete programs are in [`examples/`](https://github.com/kodee-systems/shrinkee-js/tree/main/examples).

### Convert HEIC photos to JPEG

Convert iPhone photos to JPEG for wider compatibility.

```js
const result = await client.optimize({ file: "IMG_0042.heic", format: "jpeg", quality: 80 });
await writeFile("IMG_0042.jpg", result.bytes);
```

### Make WebP and AVIF

Create both formats from the same image.

```js
for (const format of ["webp", "avif"]) {
  const result = await client.optimize({ file: "photo.jpg", format });
  await writeFile(`photo.${format}`, result.bytes);
}
```

### Make a thumbnail

The image fits inside the box and keeps its proportions. Nothing is cropped or enlarged.

```js
const result = await client.resize({ file: "photo.jpg", width: 400, height: 400, format: "webp" });
await writeFile("thumb.webp", result.bytes);
```

### Make sizes for `srcset`

If you set only the width, the height is calculated to keep the proportions. Each size is billed as one image.

```js
for (const width of [400, 800, 1600]) {
  const result = await client.resize({ file: "photo.jpg", width, format: "webp" });
  await writeFile(`photo-${width}.webp`, result.bytes);
}
```

### Shrink without changing the format

Omit `format` to keep the format of a JPEG, PNG, WebP, AVIF, or JPEG XL. HEIC, TIFF, and GIF become JPEG.

```js
const result = await client.optimize({ file: "logo.png" });
if (result.originalKept) {
  console.log("Already as small as it gets, not billed");
} else {
  await writeFile("logo.png", result.bytes);
}
```

### Work with bytes instead of files

Use this when the image is already in memory, for example after an upload or a download from object storage.

```js
const input = await readFile("photo.jpg"); // or a Blob or an ArrayBuffer
const result = await client.optimize({ file: input, format: "webp" });

const { bytes, contentType } = result; // a Uint8Array and "image/webp"
```

The snippet needs `readFile` from `node:fs/promises`.

### Process a whole folder

A failed image doesn't stop the others. Only a 401, 402, or 403, or `DAILY_CAP_REACHED` stops the run.

```js
const entries = await readdir("photos", { withFileTypes: true });
const files = entries.filter((entry) => entry.isFile()).map((entry) => path.join("photos", entry.name));
await mkdir("optimized", { recursive: true });

const run = client.processMany(
  files,
  { operation: "optimize", params: { format: "webp", quality: 80 } },
  { concurrency: 8 },
);

for await (const item of run) {
  if (item.ok) {
    await writeFile(path.join("optimized", `${path.parse(item.id).name}.webp`), item.result.bytes);
  } else {
    console.error(`${item.id}: ${item.error.code} ${item.error.message}`);
  }
}
```

Files that differ only in the extension get the same output name here, so add something to the name if your folder has such pairs. The snippet needs `mkdir`, `readdir`, and `writeFile` from `node:fs/promises`, and `path` from `node:path`.

### Optimize uploads

A handler for Express and Multer. It returns 413 or 422 when the API rejects the image and 502 for any other error, and logs the details on the server.

First: `npm install express multer`

```js
const upload = multer({ limits: { fileSize: 50 * 1024 * 1024 } });

app.post("/upload", upload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Send an image in the field 'image'" });

  try {
    const result = await client.optimize({ file: req.file.buffer, format: "webp" });
    res.type(result.contentType).send(Buffer.from(result.bytes));
  } catch (error) {
    console.error(error);
    const badImage = error.status === 413 || error.status === 422;
    res.status(badImage ? error.status : 502).json({ error: "The image could not be processed" });
  }
});

// Multer rejects a file over the limit before the handler runs.
app.use((error, req, res, next) => {
  if (error.code !== "LIMIT_FILE_SIZE") return next(error);
  res.status(413).json({ error: "The image is larger than 50 MiB" });
});
```

This is a minimal example. Anyone who can reach the endpoint can use up your API budget. Before you make it public, require a sign-in or add rate limiting. Each image is held in memory while it is processed, so also limit how many uploads run at once.

### Handle errors

The SDK throws API errors as `ShrinkeeApiError`.

```js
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
```

### Set a time limit or cancel

The default timeout for one attempt is 60 seconds.

```js
const result = await client.optimize({
  file: "photo.jpg",
  format: "webp",
  signal: AbortSignal.timeout(20_000), // the whole call, retries included
});
```

`timeoutMs` on the client limits one attempt. A `signal` ends the whole call, retries included. Pass one to a single call or to `processMany`. A canceled call fails with the code `ABORTED`.

## API

### Client

To set your own values, create the client like this instead of the client above.

```js
const client = new ShrinkeeClient({
  apiKey: process.env.SHRINKEE_API_KEY,
  timeoutMs: 60_000, // one attempt, upload and download included
  maxRetries: 2, // extra attempts; without it processMany uses 5
});
```

### Methods

| Method | Returns | What it does |
| --- | --- | --- |
| `optimize({ file, ...options })` | `ProcessResult` | Compress an image, or convert it to another format |
| `process({ file, ...options })` | `ProcessResult` | The same as `optimize` |
| `resize({ file, ...options })` | `ProcessResult` | Resize an image, and optionally convert it |
| `processMany(files, { operation, params }, { concurrency, signal, onResult })` | `AsyncIterable<ManyResult>` | Process many images, one request each. Results arrive in the order they finish |
| `whoami()` | `WhoamiIdentity` | Show which workspace the key belongs to. A quick way to test a key |

`file` is a path, a `Uint8Array` (including `Buffer`), an `ArrayBuffer`, or a `Blob`.

### Options

| Option | Used by | Meaning |
| --- | --- | --- |
| `format` | all | `webp`, `avif`, `jpeg`, `png`, or `jxl`. Default: the input format; HEIC, TIFF, and GIF become JPEG |
| `quality` | all | 1 to 100, default 75. PNG is lossless and ignores it. JPEG XL is lossless at 100 |
| `maxWidth`, `maxHeight` | `optimize` | Maximum width and height in pixels. An image already within both limits isn't resized |
| `width`, `height` | `resize` | Target size in pixels. At least one is required |
| `resizeMode` | `resize` | `fit` (default) keeps the image inside the box. `cover` fills the box, so one side can be longer than requested |
| `idempotencyKey` | single calls | Your own key for this job, 8 to 128 characters. Default: a new key for each call |

`contain` and `inside` do the same as `fit`; `outside` does the same as `cover`. No mode crops the image.

### Result

| Field | Type | Meaning |
| --- | --- | --- |
| `bytes` | `Uint8Array` | The image |
| `contentType` | `string` | For example `image/webp` |
| `originalKept` | `boolean` | `true` when the original came back and was not billed |
| `requestId` | `string` | Include it when you contact support |

Each item is `{ id, ok: true, result }` or `{ id, ok: false, error }`. `id` is the path, or your own when you pass `{ id, file }`. `onResult` is called with each item as well, for example to show progress. It can be async. If it throws, no new files start and your loop gets the error.

### Errors

`ShrinkeeApiError` has `status`, `code`, `message`, `details`, `retryAfter`, and `requestId`. The most common errors:

| Status | Code | Why | What to do |
| --- | --- | --- | --- |
| 401 | `E_AUTH_INVALID_API_KEY`, `MISSING_API_KEY` | The key is wrong, revoked, or empty | Check `SHRINKEE_API_KEY` |
| 402 | `API_SUBSCRIPTION_REQUIRED` | The workspace has no API plan | [Start one](https://shrinkee.com/dashboard/api) |
| 402 | `PAYMENT_METHOD_REQUIRED` | There is no card on file | [Add one](https://shrinkee.com/dashboard/billing) |
| 409 | `IDEMPOTENCY_KEY_REUSED` | You already used this key for a different file or different options | Use a new key |
| 413 | `HTTP_LIMIT_EXCEEDED` | The file or its dimensions are too large | See [Limits](#limits) |
| 422 | `HTTP_DECODE_FAILED`, `HTTP_INVALID_IMAGE` | The file isn't an image we can read | Check the file |
| 429 | `SERVER_BUSY`, `MINUTE_CAP_REACHED`, `HOURLY_CAP_REACHED` | The service is busy, or the workspace reached its limit per minute or hour | Retried for you |
| 429 | `DAILY_CAP_REACHED` | The workspace reached its daily image limit | Try again after midnight UTC |
| 503 | `TIME_LIMIT`, `HTTP_INTERNAL` | Processing took too long, or the service had a problem | Retried for you |
| 0 | `NETWORK_ERROR`, `TIMEOUT` | No response arrived | Retried for you |
| 0 | `ABORTED` | Your `signal` ended the call | No action needed if you canceled it on purpose |
| — | `ABORTED_AFTER_FATAL` | `processMany` stopped before it started this file, because an earlier error affects every file | Fix that error, then process this file again |

All codes: [error reference](https://shrinkee.com/docs/errors).

## Retries and billing

- HTTP 429, HTTP 503, and network errors are retried: up to 2 more times for a single call, and up to 5 more times per file in `processMany`. If the API sends `Retry-After`, the SDK waits that long. `whoami` is never retried.
- Every call has an `Idempotency-Key`, and its retries reuse it. That's why the same job isn't billed twice.
- The API remembers an `Idempotency-Key` for 7 days. Within that time, repeating a call with the same key, file, and options counts as the same job and isn't billed again. Reusing the key with a different file or different options returns 409.
- Set your own key if your program might repeat the whole job, for example after a restart:

```js
await client.optimize({ file: "photo.jpg", format: "webp", idempotencyKey: "product-1042-main" });
```

- You pay only when an image gets smaller, is converted, or is resized. Failed images and returned originals are free.
- `processMany` doesn't start new files after a 401, 402, or 403, or `DAILY_CAP_REACHED`. The remaining files come back with the code `ABORTED_AFTER_FATAL` and aren't billed.

## Limits

| Limit | Value |
| --- | --- |
| File | 50 MiB |
| Dimensions | 33,554,432 pixels in total (about 5800 × 5800), 16,384 pixels per side |
| Processing time | 30 seconds per image |
| `processMany` concurrency | 1 to 16, default 4 |
| Images per workspace | 10,000 per minute, 100,000 per hour, 1,000,000 per day |

iPhone photos of 12 or 24 megapixels fit. A 48-megapixel photo is too large and isn't billed. For a GIF, only the first frame is used. See all [limits](https://shrinkee.com/docs/api/limits).

## In the browser

**Never put an API key into browser code.** Anyone can read it there. Send the file to your own server, for example to the upload handler above:

```js
const input = document.querySelector("input[type=file]");

input.addEventListener("change", async () => {
  const form = new FormData();
  form.append("image", input.files[0]);

  const response = await fetch("/upload", { method: "POST", body: form });
  if (!response.ok) throw new Error(`Upload failed: ${response.status}`);

  document.querySelector("img").src = URL.createObjectURL(await response.blob());
});
```

## Command line

The package includes a command line tool:

```bash
npx -p @shrinkee/sdk shrinkee optimize ./photos -r --out ./optimized --format webp
npx -p @shrinkee/sdk shrinkee resize ./photos --width 400 --out ./thumbs
npx -p @shrinkee/sdk shrinkee whoami
```

All commands and flags: [shrinkee.com/docs/cli](https://shrinkee.com/docs/cli).

## Pricing

From 2.95 USD per 1,000 images (graduated), and at least 5 USD per billing period. A payment card is required. Details on [shrinkee.com/pricing](https://shrinkee.com/pricing).

## Help

- **Documentation:** [Node.js](https://shrinkee.com/docs/sdk/node), [API reference](https://shrinkee.com/docs/api), [changelog](https://github.com/kodee-systems/shrinkee-js/blob/main/CHANGELOG.md)
- **Bugs in this SDK:** [open an issue](https://github.com/kodee-systems/shrinkee-js/issues) and include the request ID. Never post your API key.
- **Account and billing:** [support@shrinkee.com](mailto:support@shrinkee.com)
- **Security problems:** follow [SECURITY.md](https://github.com/kodee-systems/shrinkee-js/blob/main/SECURITY.md). Don't report them in a public issue.
- **Contributing:** see [CONTRIBUTING.md](https://github.com/kodee-systems/shrinkee-js/blob/main/CONTRIBUTING.md)

## License

[MIT](https://github.com/kodee-systems/shrinkee-js/blob/main/LICENSE). Shrinkee is developed by [Kodee](https://www.kodeedev.com).
