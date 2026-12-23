# AI Model Validation Report

Status: **Not clinically validated; evaluation evidence incomplete.** Snapshot date: 2026-11-03.

## Implemented inference path

- Backend adapter: `backend/services/oralApiService.js`.
- Image API: FastAPI route `POST /api/analyze-oral-image` in `aipipe/aipipe/main.py`.
- Request: multipart form field `file`; JPEG/PNG/WebP are accepted by the AI service. The backend performs signature, dimensions, aspect-ratio and checksum checks before storage.
- Provider client: Ollama Cloud using the configured Gemma vision model. The checked local service reported model `gemma4:31b-cloud`.
- Authentication: the backend-to-local-AIPipe request uses no separate API key; AIPipe has its own Ollama Cloud credential, which is not recorded here.
- Persistence: the backend stores the provider JSON response in `ai_analyses.raw_response`, normalized fields separately, and records status/attempts.
- Verification: real inference against a synthetic image completed HTTP 200; PostgreSQL showed `SUCCESS`, model version present, raw response stored, and one attempt. The model returned `IMAGE_INSUFFICIENT` for a synthetic illustration. This confirms service connectivity and persistence only.

## Model and evidence inventory

| Evidence item | Finding |
|---|---|
| Inference code | Prompted general-purpose vision-language model call; response constrained to `NORMAL`, `ABNORMAL`, or `UNCERTAIN`. |
| Training code/checkpoint | No project checkpoint (`.pt`, `.pth`, `.onnx`, `.h5`, `.keras`, `.safetensors`, or `.ckpt`) found under the AI service directory. |
| Dataset and unique patients | Not supplied / unknown. |
| Dataset provenance and licence | Not supplied / unknown. |
| Annotation methodology | Not supplied. |
| Training/validation/test splits | Not supplied; no application-specific trained classifier was evidenced. |
| Accuracy, sensitivity, specificity, F1, confusion matrix, false positives/negatives | Not available; no values are claimed. |
| Independent evaluation and condition-wise results | Not supplied. |
| Model provenance | Not returned in the verified provider response. The unsupported configured provenance fallback was removed; field remains absent rather than invented. |

## Safety and limitations

This service uses a prompted general-purpose LLM; a successful request is not evidence that the model is clinically valid, trained for oral disease, or suitable for screening. The synthetic test photograph is not an evaluation dataset. The model's classification may be `IMAGE_INSUFFICIENT` even when the application-side quality status is `ACCEPTABLE`.

The backend skips images marked `POOR`, but pixel-level blur/lighting validation is not independently computed by the server, and oral-cavity content is not reliably rejected before inference. Client-provided quality flags are not a substitute for a validated quality detector.

AI results remain advisory and separate from signed clinician decisions. UI output is marked **NOT FOR CLINICAL USE**. Do not use this integration to diagnose, rule out disease, or direct treatment.

## Evidence required to unblock clinical-model claims

1. Identifiable model/checkpoint and version, owner, architecture, and reproducible inference instructions.
2. Dataset inventory with sources, patient/image counts, consent/legal basis, licences, deduplication and patient-level splits.
3. Annotation protocol and qualified annotator/adjudication details.
4. Locked independent test set and reproducible confusion matrix, sensitivity, specificity, F1, confidence intervals, false-positive/negative counts, and per-condition performance.
5. External clinical/independent evaluation, limitations, intended-use statement, and monitoring plan.
6. Server-validated rejection behavior for corrupted, unrelated, and poor-quality images.

No hidden jury dataset was accessed or used.
