import { DEFAULT_BASE_URL } from "./config.js";

export const HELP = `shrinkee — Shrinkee image API

Usage:
  shrinkee login [--token <key>] [--base-url <url>]
  shrinkee logout
  shrinkee whoami [--json] [--token <key>] [--base-url <url>]
  shrinkee optimize <inputs...> [--format webp|avif|jpeg|png|jxl] [--quality 1-100]
      [--max-width <px>] [--max-height <px>] [--out <file|dir>]
      [--recursive | -r] [--concurrency <n>] [--overwrite] [--dry-run] [--quiet] [--json]
      [--token <key>] [--base-url <url>]
  shrinkee resize <inputs...> (--width <px> | --height <px>) [--mode fit|cover|contain|inside|outside]
      [--format webp|avif|jpeg|png|jxl] [--quality 1-100] [--out <file|dir>]
      [--recursive | -r] [--concurrency <n>] [--overwrite] [--dry-run] [--quiet] [--json]
      [--token <key>] [--base-url <url>]

Inputs may be files, directories, or quoted glob patterns (* ? **).
--out <dir> is required for more than one input or any directory.
One file and no --out writes next to that file. Each image is its own request.
Skipped files (output already exists) are not sent. --overwrite sends them again.
Of files with the same output name, such as a.jpg and a.png with --format, only one is sent.
Limits: https://shrinkee.com/docs/api/limits

The API key is read from --token, then SHRINKEE_API_KEY, then the stored config.
The base URL is read from --base-url, then SHRINKEE_API_BASE, then the stored config,
then ${DEFAULT_BASE_URL}.

login calls GET /v1/whoami and stores the key only when that returns 200.
The key is never printed. A stored key is shown as sk_… plus its last 4 characters.

Exit codes:
  0    every file succeeded or was skipped
  1    at least one file failed
  2    usage error; login and whoami also use 2 when authentication fails
  3    fatal stop (401, 402, 403, or DAILY_CAP_REACHED); login and whoami use 3 for a network error
  130  interrupted
`;
