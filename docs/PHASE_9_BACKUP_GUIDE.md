# Phase 9 — Backup and Recovery Guide

The existing operational instructions are maintained in [BACKUP_RESTORE.md](./BACKUP_RESTORE.md). They cover PostgreSQL custom-format dumps, uploaded image/report files, secret/key custody, retention, restore safety and a restore drill.

## Required backup set

1. PostgreSQL database dump.
2. `backend/uploads` or the Compose `uploads` volume, because the database stores file references rather than the file bytes.
3. Secret material held separately in an approved password manager/secret store; never put it in the dump repository or this report.

## Operations guidance

- Schedule encrypted backups to a separate failure domain and restrict access to dumps containing patient information.
- Keep the database and corresponding uploads from compatible points in time.
- Before a migration or release, create a labeled backup and verify that it is readable.
- Restore to a new, isolated target first, compare application/database health, and record the drill result before considering live recovery.
- Do not run `ops/verify-restore.ps1` without reviewing its target and authorization: its existing documented flow creates and drops a scratch restore database. No backup/restore script was executed for this work.

## Current status

The scripts and guidance exist. A scheduled production backup, off-site retention, encryption-at-rest policy, and a current restore drill were not verified in this session. Production operations must complete those checks before go-live.

