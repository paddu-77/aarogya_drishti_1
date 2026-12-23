# Deployment Guide

Use the existing Compose/Caddy deployment instructions in [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) and its environment template. This note captures the current local verification and AI connectivity requirements.

## Local development

1. Start PostgreSQL and apply migrations from `backend`:
   ```powershell
   cd C:\path\to\aarogya-drishti\backend
   npm run migrate
   ```
2. Start the existing FastAPI AIPipe service from `aipipe\aipipe`:
   ```powershell
   cd C:\path\to\aarogya-drishti\aipipe\aipipe
   python main.py
   ```
   Confirm its `/health` endpoint responds. Do not print or commit its Ollama credential.
3. Ensure `backend/.env` uses a protocol and URL reachable from the backend. The currently verified local setting is:
   `ORAL_API_URL=http://127.0.0.1:8010/api/analyze-oral-image`
4. Ensure `FRONTEND_URL=http://localhost:3000` for the local Vite origin. For hosted frontends, set the exact public origin(s), comma-separated; do not use a credentialed wildcard.
5. Start the API and frontend in separate terminals:
   ```powershell
   cd C:\path\to\aarogya-drishti\backend
   npm start
   ```
   ```powershell
   cd C:\path\to\aarogya-drishti\frontend
   npm start
   ```
6. Verify `http://localhost:5001/api/health`; check database/migration state and `integrations.ai_api.reachable`. Restart the backend after environment edits.

## Deployment requirements

- A local loopback AIPipe URL does not work from a separately networked container. Configure a backend-reachable private service hostname or authenticated deployment URL.
- Set backend secrets only in the backend/deployment secret store; never expose them via `VITE_*` variables or logs.
- Configure production OTP delivery and verify actual provider delivery. Development OTP mode is not production-ready.
- Configure STUN/TURN when video must work across NAT or separate networks.
- Confirm HTTPS, public DNS, exact CORS origin, backups, uploads persistence, and `/api/health` after deployment.
- Passing local tests does not establish clinical model validity or regulatory approval; see [AI_MODEL_VALIDATION_REPORT.md](./AI_MODEL_VALIDATION_REPORT.md).
