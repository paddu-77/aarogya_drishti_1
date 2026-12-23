# Phase 8 — Remaining Issues

- Chart rendering remains a sizable deferred download (413.74 KB raw / 111.73 KB gzip).
- API timing covers a small local synthetic dataset, not representative production concurrency.
- PostgreSQL historical query telemetry is unavailable because `pg_stat_statements` is not enabled; index decisions should be revisited with production-sized data and query statistics.
- Image upload/read throughput was not benchmarked.
- Responsive checks covered the logged-out page and Health Worker dashboard, not every route/device combination.
- PWA installation and a real browser offline/reconnect drill remain manual checks. Automated offline-sync tests passed.
- No migration or additional index was added.

