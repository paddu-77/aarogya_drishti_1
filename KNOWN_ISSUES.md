# Known Issues and Blockers

Status snapshot: 2026-11-03.

1. **Official evaluation rules unavailable:** `AAROHAN_Aarogya_Drishti_Final_Evaluation_Rules_12_Nov_2026.pdf` was not found in the workspace. Provide the PDF for clause-by-clause review.
2. **No validated oral-disease classifier evidence:** The configured integration is a prompted Gemma vision LLM via Ollama Cloud. No training checkpoint, dataset/licence documentation, or independent metrics were found. Treat all output as experimental and NOT FOR CLINICAL USE.
3. **Server-side image quality/content checks incomplete:** The backend checks file signature and geometry and respects supplied poor-image flags, but does not independently measure blur/lighting or reliably reject non-oral content before inference.
4. **AI provenance not returned:** The verified provider response reported a model identifier but no training provenance. The unsupported provenance environment fallback has been cleared; do not populate it without evidence.
5. **Local-only AI URL:** `backend/.env` now points to `http://127.0.0.1:8010/api/analyze-oral-image`, verified in this local setup. This address is not usable from Docker or another device unless service networking is configured accordingly. Set an inference URL reachable from the backend in each deployment.
6. **Production OTP unavailable:** Current local mode returns test OTPs. Configure and verify MSG91 or Twilio before production.
7. **Video ICE unavailable:** Signaling routes exist, but no STUN/TURN server is configured. Real cross-network video connectivity is not proven.
8. **Public deployment unverified:** No public deployment URL was provided. TLS, DNS, production CORS, and multi-device operation remain unverified.
9. **Vite bundle warning:** Production frontend build passes, but the main JavaScript chunk exceeds 500 kB. Code splitting could reduce it.
10. **Existing feature reports are not clinical validation:** Passing synthetic-data tests validate application behavior, not healthcare outcomes, model accuracy, translation quality, or regulatory compliance.
