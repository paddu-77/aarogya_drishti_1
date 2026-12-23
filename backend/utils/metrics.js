// In-process request metrics for the system monitor. Values reset when the API process restarts.
const startedAt = Date.now();
const MAX_EVENTS = 120;
const recent = [];
const totals = {
  requests: 0,
  status_2xx: 0,
  status_4xx: 0,
  status_5xx: 0,
  auth_failures: 0,
  duration_sum_ms: 0,
  db_pool_errors: 0,
  slow_queries: 0,
};

function recordRequest(entry) {
  const status = Number(entry.status) || 0;
  const durationMs = Number(entry.durationMs) || 0;
  totals.requests += 1;
  totals.duration_sum_ms += durationMs;
  if (status >= 500) totals.status_5xx += 1;
  else if (status >= 400) totals.status_4xx += 1;
  else if (status >= 200) totals.status_2xx += 1;
  if (status === 401) totals.auth_failures += 1;
  recent.push({
    ts: new Date().toISOString(),
    method: entry.method,
    path: entry.path,
    status: status,
    duration_ms: Math.round(durationMs),
  });
  if (recent.length > MAX_EVENTS) recent.shift();
}

function recordPoolError() { totals.db_pool_errors += 1; }
function recordSlowQuery() { totals.slow_queries += 1; }

function snapshot() {
  return {
    collected_since: new Date(startedAt).toISOString(),
    process_uptime_s: Math.round(process.uptime()),
    collector_uptime_s: Math.round((Date.now() - startedAt) / 1000),
    totals: {
      requests: totals.requests,
      status_2xx: totals.status_2xx,
      status_4xx: totals.status_4xx,
      status_5xx: totals.status_5xx,
      auth_failures: totals.auth_failures,
      avg_duration_ms: totals.requests ? Math.round(totals.duration_sum_ms / totals.requests) : 0,
      db_pool_errors: totals.db_pool_errors,
      slow_queries: totals.slow_queries,
    },
    recent: recent.slice().reverse().slice(0, 40),
    note: "Metrics are in-memory for this API process and reset on restart. They are not historical analytics.",
  };
}

module.exports = { recordRequest, recordPoolError, recordSlowQuery, snapshot };
