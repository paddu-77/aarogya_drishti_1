# Backup and restore

What must be backed up:
1. PostgreSQL database `aarogya_drishti` (scripts below).
2. Uploaded oral images and reports: `backend/uploads` locally, Docker volume `uploads` in compose. The database only stores file names.
3. Secrets (`backend/.env`, root `.env`), especially `DATA_ENCRYPTION_KEY`, kept in a password manager. Not in `backups/`.

`backups/` is git-ignored. Copy dumps off the machine (another disk / object storage); a backup on the same disk is not a backup.

## Scripts

| Script | Purpose |
|--------|---------|
| `ops/backup-db.ps1`, `ops/backup-db.sh` | Read-only `pg_dump -Fc` to `backups/<db>-<yyyyMMdd-HHmmss>[-label].dump`, prunes to the last N unlabelled dumps |
| `ops/restore-db.ps1`, `ops/restore-db.sh` | `pg_restore` into a TARGET database, created if missing |
| `ops/verify-restore.ps1` | Restore drill: backup, restore to `aarogya_drishti_restore_test`, compare row counts of every table, drop the scratch DB |

Connection: `-DatabaseUrl`/`--url`, else `$env:DATABASE_URL`, else `DATABASE_URL` from `backend/.env`. The password is passed to the
PostgreSQL tools only via `PGPASSWORD` inside the script process and is never printed. The PowerShell scripts look for
`pg_dump` on PATH, then in `C:\Program Files\PostgreSQL\<newest>\bin` (override with `-PgBin`).

### Backup

```powershell
.\ops\backup-db.ps1                       # keep last 14
.\ops\backup-db.ps1 -Keep 30
.\ops\backup-db.ps1 -Label pre-003        # before a migration; labelled dumps are never pruned automatically
```
```bash
ops/backup-db.sh --keep 14
ops/backup-db.sh --compose                # dump from the compose "postgres" service (no host client needed)
```

Uploads (compose):
```bash
docker run --rm -v aarogya-drishti_uploads:/data:ro -v "$PWD/backups:/out" alpine \
  tar czf /out/uploads-$(date +%Y%m%d-%H%M%S).tar.gz -C /data .
```
Uploads (local Windows): `Compress-Archive backend\uploads\* backups\uploads-$(Get-Date -f yyyyMMdd-HHmmss).zip`

### Restore

```powershell
.\ops\restore-db.ps1 -DumpFile backups\aarogya_drishti-20261031-111421.dump -TargetDb aarogya_drishti_copy
.\ops\restore-db.ps1 -DumpFile latest -TargetDb aarogya_drishti_copy
```
```bash
ops/restore-db.sh --file latest --target aarogya_drishti_copy --compose
```

Safety rules built into the scripts:
- Restoring into the live database name (the one in `DATABASE_URL`) is refused unless `-Force` / `--force`.
- Restoring into an existing database that already has tables is refused unless `-Force` / `--force`.
- The archive is validated (`pg_restore --list`) before anything is created.

**Never restore over the live database without written approval.** If approved:
1. Take a fresh labelled backup of the current state: `.\ops\backup-db.ps1 -Label pre-restore`.
2. Stop the API (`docker compose stop backend`, or stop `npm start`).
3. `.\ops\restore-db.ps1 -DumpFile <file> -TargetDb aarogya_drishti -Force`
4. Restore the matching uploads archive, start the API, check `/api/health` and log in.

Safer alternative: restore into a new name, check it, then point `DATABASE_URL` at it.

## Schedule

Windows Task Scheduler (daily 02:00, run whether user is logged on or not, as an account that can read `backend\.env`):
```powershell
$repo = 'C:\path\to\aarogya-drishti'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$repo\ops\backup-db.ps1`" -Keep 14" -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Daily -At 2am
Register-ScheduledTask -TaskName 'AarogyaDrishti-DB-Backup' -Action $action -Trigger $trigger -RunLevel Limited
```
Add a weekly task running `ops\verify-restore.ps1` (exit code 1 = FAIL).

cron (Linux, compose deployment):
```cron
15 2 * * *  cd /opt/aarogya-drishti && ops/backup-db.sh --compose --keep 14 >> /var/log/aarogya-backup.log 2>&1
```

## Retention

- Default: last 14 unlabelled daily dumps (`-Keep` / `--keep`).
- Suggested: 14 daily on the server, plus weekly copies kept 8 weeks and monthly copies kept 12 months off-site.
- Labelled dumps (`-Label pre-003`) are kept until deleted by hand.
- Dumps contain patient data (synthetic here, real later): store encrypted, restrict access, delete according to the data retention policy.

## Restore drill

Run monthly and after every schema migration:
```powershell
.\ops\verify-restore.ps1                 # new backup of live -> restore to aarogya_drishti_restore_test -> compare -> drop scratch
.\ops\verify-restore.ps1 -DumpFile backups\<older>.dump -SkipRowCountMatch   # check an older dump restores cleanly
```
The live database is only read (`pg_dump` and `count(*)` in read-only sessions). Only `aarogya_drishti_restore_test` is dropped.
`PASS*` means a live table changed while the dump ran and the restored count lies between the before/after counts.
Record the date, dump file and result.

Last recorded drill (2026-10-31, local PostgreSQL 18): 24 tables, 160 rows, all PASS, 5 s.
