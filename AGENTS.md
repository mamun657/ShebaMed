<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## ShebaMed project notes

- Checks: `npm run lint`, `npm run typecheck`, `npm test` (vitest; integration tests use `TEST_MONGODB_URI` with throwaway DBs), `npm run build`, `npm run test:e2e` (Playwright has no `webServer`: start `npm run dev` on :3000 first).
- OCR/extraction benchmark (synthetic labeled documents, real pipeline, throwaway DB on `TEST_MONGODB_URI`, real Groq calls): `node --env-file=.env.local --import tsx scripts/ocr-benchmark.ts <label> [--no-ai] [--only=case1,case2]` → `scripts/ocr-bench-results/<label>.json`. Bump `processingVersion` / `extractionPromptVersion` in `lib/processing.ts` when OCR or prompt behaviour changes (the extraction cache key includes the prompt version).
- Optional env: `GROQ_EXTRACTION_REASONING_EFFORT` (default `low`), `GROQ_TIMEOUT_MS` (default 60000), `MAX_IMAGE_MEGAPIXELS` (default 40).
