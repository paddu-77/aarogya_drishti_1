# Phase 8 — Performance Measurements

## Frontend bundle

Vite's pre-optimization build recorded by the preceding validation run had a main JavaScript bundle of about **1,136 KB raw / 325.64 KB gzip**. The optimized build reports:

| Asset | Raw | Gzip | Notes |
|---|---:|---:|---|
| Initial entry (`index-BYuNQnjq.js`) | 450.56 KB | 154.04 KB | Route modules and charts are no longer in the entry chunk |
| Deferred chart (`ChartCard-BtJXyHx6.js`) | 413.74 KB | 111.73 KB | Loaded only when a chart-bearing route renders |

Compared with the recorded baseline, the initial entry is approximately **60.3% smaller raw** and **52.7% smaller gzip**. The chart code is deferred, not eliminated; dashboards that render charts still download that chunk.

## API request and timing evidence

- Medical Officer and Patient Navigator dashboard loads now get escalated and overdue counters from the summary response; the two former separate counter requests are removed. This is a reduction from three requests to one for those summary/counter data, not a claim that every dashboard makes only one request.
- Thirty local authenticated `/dashboard/summary` samples against the synthetic development database: **p50 31.38 ms, p95 76.23 ms, maximum 292.32 ms**. This is a local sample and not a production SLO or a before/after comparison.
- No comparable pre-change API timing capture existed; a numerical backend latency improvement is therefore not claimed.
- The database query plans observed during inspection were sub-2-ms for the four representative scoped queries listed in the implementation report. No new index was added based on the current small development dataset.

## Image and offline paths

Image files are still preserved unmodified for clinical history and audit. Asynchronous reads avoid blocking the Node.js event loop during the affected file reads, and replacement processing reuses its SHA-256 digest. Upload throughput and event-loop delay were not benchmarked, so no numerical image-processing gain is claimed.

The service worker continues to cache the app shell/static assets and excludes API responses; encrypted IndexedDB and the existing sync queue remain intact. The offline-sync automated suite passed 14 checks. An install-and-disconnect browser drill was not performed.

## Responsive observation

The logged-out page and signed-in Health Worker dashboard were checked in a browser at requested widths **390 px, 768 px and 1440 px**. No horizontal overflow was observed. Browser-reported content widths were limited by the vertical scrollbar on some viewports. These checks do not replace device testing across the full clinical workflows.

## Limits

- The deferred chart chunk remains 111.73 KB gzip.
- `pg_stat_statements` is not enabled; cumulative scan counters are not reliable slow-query evidence.
- The local API sample is not a production load test.
- Image throughput, mobile-device performance, and browser offline installation/sync remain manual checks.

