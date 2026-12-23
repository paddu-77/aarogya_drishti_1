# Test Results

Verification run: 2026-11-03 against the existing PostgreSQL database and local AIPipe service, using synthetic test records. The test server used port `5002` so the existing port-5001 process was not replaced.

| Command | Result |
|---|---|
| `npm run test:auth` | 222 passed, 0 failed |
| `npm run test:e2e` | 20/20 steps passed |
| `npm run test:requirements` | 121 passed, 0 failed (final run after adding the skipped-image safety-label assertion). |
| `npm run test` | 35 passed, 0 failed |
| Frontend `npm run build` | Passed; Vite emitted a large-chunk advisory (>500 kB). |
| Frontend `npm run check:i18n` | Passed; 856 used static keys covered by English and Telugu. |
| Backend `node --check` on changed JavaScript | Passed. |

## AI evidence exercised

- AI health probe reported configured and reachable for the local AIPipe service.
- A real synthetic-image request returned HTTP 200; raw response was stored and model version was captured as `gemma4:31b-cloud`.
- The model returned `IMAGE_INSUFFICIENT` for a synthetic illustration. This is not a clinical classification accuracy test.
- Poor-flagged images were persisted as `SKIPPED / IMAGE_INSUFFICIENT` with zero attempts.
- Requirements tests verify raw response storage, advisory disclaimer, `NOT FOR CLINICAL USE`, and demonstration labeling.
- No model validation metrics or clinical efficacy are inferred from these tests.

The configured deployment URL, SMS delivery, video across external networks, and official evaluation PDF were not validated by these test runs.
