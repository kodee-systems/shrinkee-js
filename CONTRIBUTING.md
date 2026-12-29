# Contributing

Issues and pull requests are welcome.

```bash
npm ci
npm run build
npm run lint
npm run typecheck
npm test
```

Node.js 20, 22, and 24 are the supported versions. The real-key smoke is separate: set `SHRINKEE_API_KEY`, then run `node scripts/smoke.mjs`.
