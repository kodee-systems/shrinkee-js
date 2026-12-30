# Changelog

## 1.0.1 — 2026-12-30

- The CLI no longer sends two files that would be written to the same output, where one paid result overwrote the other. The second one fails with `OUTPUT_NAME_CONFLICT`. A file that is named twice for the same output is sent once.
- The README says that the folder example gives files differing only in extension one output name
- The README writes the price in USD, so that no page reads it as a formula
- The README names 403, next to 401 and 402, among the answers that stop a run

## 1.0.0 — 2026-12-29, first public release

- Node and browser clients for one image per request
- `process`, `optimize`, `resize`, and `whoami`
- `processMany` with a concurrency limit
- WebP, AVIF, JPEG, PNG, and JPEG XL
- Retries on 429 and 503, and an idempotency key on each call
