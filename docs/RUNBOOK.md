# Runbook

## Start / stop

| | Docker Compose | Local (Windows) |
|-|----------------|-----------------|
| Start | `docker compose up -d` | `cd backend; npm start` and `cd frontend; npm start` |
| Stop | `docker compose stop` (keeps data) | Ctrl+C in each terminal |
| Restart API | `docker compose restart backend` | restart `npm start` |
| Status | `docker compose ps` | - |
| Deploy new version | `git pull && docker compose build && docker compose up -d` | `npm install`, `npm run migrate`, restart |

`docker compose down` keeps volumes. **`docker compose down -v` deletes the database and uploads.** Do not use it in production.

## Health check

```bash
curl -s https://$DOMAIN/api/health
# 200 {"status":"ok","database":"connected"}
# 503 {"status":"error","database":"unavailable"}
```
Locally: `Invoke-RestMethod http://localhost:5001/api/health`. Containers have Docker `HEALTHCHECK`s (`docker compose ps` shows `healthy`).

## Logs

The API writes logs to stdout/stderr; structured log lines are JSON, one object per line. Caddy access logs are JSON on stdout.
```bash
docker compose logs -f backend
docker compose logs --since 1h backend | grep '^{' | jq 'select(.level=="error")'
docker compose logs -f caddy
```
Docker keeps them under its log driver; configure rotation (`/etc/docker/daemon.json`: `"log-opts": {"max-size": "20m", "max-file": "5"}`).

## Common incidents

### Database down
Symptom: `/api/health` returns 503 `database: unavailable`; API requests fail with 5xx.
1. `docker compose ps postgres` / `docker compose logs --tail 100 postgres` (locally: the `postgresql-x64-18` Windows service).
2. Disk full is the usual cause: `df -h`, `docker system df`. Free space, then `docker compose up -d postgres`.
3. The API reconnects by itself once PostgreSQL is back; confirm with `/api/health`.
4. If data is damaged, follow docs/BACKUP_RESTORE.md (restore into a new name first).

### AI analysis API down
Symptom: analyses stored with status FAILED; screenings and images are kept.
1. Check backend logs for the oral API error/timeout and `ORAL_API_URL` reachability from the server.
2. Nothing is lost; re-run the analysis for affected screenings once the API is back (`POST /api/screenings/:id/analyze`).
   `GET /api/screenings/ai/status` shows whether the AI API is configured.
3. If the key was rotated, update `ORAL_API_KEY` in `backend/.env` and `docker compose up -d backend`.

### SMS provider down
Symptom: patient OTP request returns 502 `SMS_FAILED` (provider error); staff login unaffected.
503 `SMS_NOT_CONFIGURED` instead means `SMS_PROVIDER`/credentials are missing from `backend/.env`.
1. Check backend logs for the MSG91/Twilio response; check provider status page and account balance / DLT template.
2. Do not enable `PATIENT_OTP_DEV_MODE` in production (it is ignored when `NODE_ENV=production` anyway).
3. Patients can be assisted by staff in the meantime.

## Rotate secrets

1. Generate the new value (`openssl rand -base64 48`).
2. Update `backend/.env` (or root `.env` for `POSTGRES_PASSWORD`).
3. `docker compose up -d backend`.

| Secret | Effect of rotation |
|--------|--------------------|
| `JWT_SECRET` | All staff and patient sessions become invalid; everyone logs in again. |
| `OTP_HASH_SECRET` | Pending OTPs stop working; users request a new one. |
| `DATA_ENCRYPTION_KEY` | Do not simply replace: data encrypted with the old key becomes unreadable. Needs a re-encryption step; keep the old key. |
| `POSTGRES_PASSWORD` | Change the role password first: `docker compose exec postgres psql -U aarogya -c "ALTER ROLE aarogya PASSWORD '...'"`, then update `.env` and `docker compose up -d backend`. |
| `ORAL_API_KEY`, SMS keys | Rotate at the provider, update `.env`, restart backend. |

## Revoke sessions

- One staff user: deactivate the user (admin UI, or `UPDATE users SET is_active = false WHERE email = '...'`).
  Every API request re-checks the user in PostgreSQL, so existing tokens are rejected with 401 immediately.
- Everyone: rotate `JWT_SECRET`.
- A user's logout already revokes that token (`revoked_tokens`).

## Migrations

Never run `npm run setup-db` / `utils/setupDatabase.js` on a database with data: it drops all tables.
1. Backup first: `.\ops\backup-db.ps1 -Label pre-<migration>` (compose: `ops/backup-db.sh --compose --label pre-<migration>`).
2. Apply:
   - Local: `cd backend; npm run migrate`
   - Compose: migrations run automatically on backend start (`docker compose up -d backend`), or explicitly
     `docker compose run --rm backend node utils/migrate.js`.
3. Output is `Applied: <files>` or `Database is up to date`. Each file runs in a transaction and is recorded in `schema_migrations`.
4. On `Migration failed`, the failing file was rolled back; fix it and rerun. To undo an applied migration, restore the
   pre-migration backup (docs/BACKUP_RESTORE.md).
