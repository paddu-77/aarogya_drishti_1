import os
import io
import json
import logging
import re
import base64

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, UnidentifiedImageError

load_dotenv()

CLOUDFLARE_ACCOUNT_ID = (os.getenv("CLOUDFLARE_ACCOUNT_ID") or "").strip()
CLOUDFLARE_AUTH_TOKEN = (os.getenv("CLOUDFLARE_AUTH_TOKEN") or "").strip()
CLOUDFLARE_MODEL = (
    os.getenv("CLOUDFLARE_MODEL") or "@cf/meta/llama-3.2-11b-vision-instruct"
).strip()
CLOUDFLARE_TIMEOUT_SECONDS = int(os.getenv("CLOUDFLARE_TIMEOUT_SECONDS") or "120")
MODEL = CLOUDFLARE_MODEL

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("oral-image-api")

app = FastAPI(
    title="Oral Image Analysis API",
    description="AI-assisted oral cavity image screening using Cloudflare Workers AI",
    version="1.2.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

ORAL_ANALYSIS_PROMPT = """
You are an AI assistant performing preliminary visual screening of oral cavity photographs.

Analyze only what is visible in the image. Do not invent findings.

Examine visible areas when they appear in the photograph:
teeth, gums, tongue, inner cheeks, floor of mouth, palate, and lips.

Classify the image into exactly one of:
NORMAL
ABNORMAL
UNCERTAIN

NORMAL: no obvious visible abnormality can be identified in the visible areas.
ABNORMAL: one or more potentially abnormal visible findings are identified (for example discoloration, ulcer-like areas, white or red patches, swelling). These findings may require further clinical assessment. They do not confirm any disease.
UNCERTAIN: the image is unclear, the oral cavity is not sufficiently visible, or findings cannot be classified reliably.

Return ONLY a valid JSON object with this exact structure:
{
    "classification": "NORMAL",
    "confidence": 0,
    "observations": [],
    "abnormalities": [],
    "recommendation": "",
    "image_quality": "GOOD"
}

Rules:
- Do not diagnose oral cancer or any other disease.
- Do not claim the image confirms cancer, precancer, or malignancy.
- Do not recommend treatment, medication, surgery, or biopsy.
- Do not replace a medical or dental professional.
- Confidence must be an integer from 0 to 100.
- Observations must describe only visible features.
- If uncertain, explain why in observations.
- recommendation MUST state that a Medical Officer / qualified clinician must review the photograph before any clinical decision.
- If image quality is poor, use UNCERTAIN and image_quality POOR.
- Do not include Markdown code fences or any text outside the JSON object.
""".strip()

CLINICAL_REVIEW_REQUIRED = (
    "Medical Officer review is required. This AI output is advisory only, "
    "does not confirm or rule out oral cancer or any disease, and must not "
    "be used as a diagnosis or treatment recommendation."
)


class CloudflareAIError(Exception):
    def __init__(self, status_code, detail):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def credentials_configured():
    return bool(CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AUTH_TOKEN and CLOUDFLARE_MODEL)


def extract_json_response(ai_output):
    if not ai_output:
        raise ValueError("Cloudflare returned an empty model response")

    ai_output = ai_output.strip()
    ai_output = re.sub(r"^```(?:json)?\s*", "", ai_output, flags=re.IGNORECASE)
    ai_output = re.sub(r"\s*```$", "", ai_output)
    ai_output = ai_output.strip()

    try:
        result = json.loads(ai_output)
        if isinstance(result, dict):
            return result
    except json.JSONDecodeError:
        pass

    start = ai_output.find("{")
    end = ai_output.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("No valid JSON object found in Cloudflare model response")

    result = json.loads(ai_output[start:end + 1])
    if not isinstance(result, dict):
        raise ValueError("Cloudflare model response must be a JSON object")
    return result


def validate_ai_result(result):
    classification = str(result.get("classification", "")).upper().strip()
    allowed = ["NORMAL", "ABNORMAL", "UNCERTAIN"]
    if classification not in allowed:
        raise ValueError("Invalid classification: " + classification)

    try:
        confidence = int(result.get("confidence", 0))
    except (ValueError, TypeError):
        confidence = 0
    confidence = max(0, min(100, confidence))

    observations = result.get("observations", [])
    if not isinstance(observations, list):
        observations = [str(observations)]

    abnormalities = result.get("abnormalities", [])
    if not isinstance(abnormalities, list):
        abnormalities = [str(abnormalities)]

    recommendation = result.get("recommendation") or CLINICAL_REVIEW_REQUIRED
    recommendation = str(recommendation).strip()
    if "medical officer" not in recommendation.lower() and "clinician" not in recommendation.lower():
        recommendation = recommendation.rstrip(".") + ". " + CLINICAL_REVIEW_REQUIRED

    image_quality = str(result.get("image_quality", "UNKNOWN")).upper()

    return {
        "classification": classification,
        "confidence": confidence,
        "observations": observations,
        "abnormalities": abnormalities,
        "recommendation": recommendation,
        "image_quality": image_quality,
    }


def detect_mime_type(image_bytes):
    try:
        with Image.open(io.BytesIO(image_bytes)) as img:
            fmt = (img.format or "").upper()
    except (UnidentifiedImageError, OSError):
        return None
    return {
        "JPEG": "image/jpeg",
        "JPG": "image/jpeg",
        "PNG": "image/png",
        "WEBP": "image/webp",
    }.get(fmt)


def cloudflare_run_url():
    return "https://api.cloudflare.com/client/v4/accounts/{}/ai/run/{}".format(
        CLOUDFLARE_ACCOUNT_ID,
        CLOUDFLARE_MODEL,
    )


def parse_cloudflare_text(payload):
    if not isinstance(payload, dict):
        raise ValueError("Cloudflare response was not a JSON object")

    result = payload.get("result")
    content = result.get("response") if isinstance(result, dict) else None
    if isinstance(content, str) and content.strip():
        return content
    if isinstance(content, (dict, list)):
        return json.dumps(content)
    raise ValueError("Cloudflare response did not contain model output in result.response")


def analyze_with_cloudflare(image_bytes):
    if not credentials_configured():
        raise CloudflareAIError(
            503,
            "Cloudflare Workers AI is not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AUTH_TOKEN in aipipe/aipipe/.env.",
        )
    if not image_bytes:
        raise CloudflareAIError(400, "Uploaded image is empty.")

    mime_type = detect_mime_type(image_bytes) or "image/jpeg"
    encoded = base64.b64encode(image_bytes).decode("ascii")
    data_uri = "data:{};base64,{}".format(mime_type, encoded)
    url = cloudflare_run_url()
    headers = {
        "Authorization": "Bearer " + CLOUDFLARE_AUTH_TOKEN,
        "Content-Type": "application/json",
    }
    payload = {
        "messages": [
            {"role": "system", "content": ORAL_ANALYSIS_PROMPT},
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": "Analyze this oral cavity photograph. Return only the requested JSON result.",
                    },
                    {"type": "image_url", "image_url": {"url": data_uri}},
                ],
            }
        ],
        "max_tokens": 1000,
        "temperature": 0,
    }

    logger.info("Sending image to Cloudflare Workers AI. Model: %s", CLOUDFLARE_MODEL)

    try:
        response = requests.post(
            url,
            headers=headers,
            json=payload,
            timeout=CLOUDFLARE_TIMEOUT_SECONDS,
        )
    except requests.Timeout:
        raise CloudflareAIError(504, "Cloudflare Workers AI request timed out.")
    except requests.RequestException as err:
        logger.warning("Cloudflare network request failed (%s)", type(err).__name__)
        raise CloudflareAIError(502, "Unable to reach Cloudflare Workers AI.") from err

    status = response.status_code
    logger.info("Cloudflare HTTP status: %s", status)
    body = None
    invalid_json = False
    try:
        body = response.json()
    except ValueError:
        invalid_json = True
        logger.info("Cloudflare response structure: HTTP %s, non-JSON body", status)
    else:
        top_level_keys = sorted(body.keys()) if isinstance(body, dict) else []
        result = body.get("result") if isinstance(body, dict) else None
        content = result.get("response") if isinstance(result, dict) else None
        logger.info(
            "Cloudflare response structure: top_level_keys=%s result_keys=%s response_type=%s response_length=%s",
            top_level_keys,
            sorted(result.keys()) if isinstance(result, dict) else [],
            type(content).__name__,
            len(content) if isinstance(content, str) else None,
        )

    if status == 400:
        raise CloudflareAIError(502, "Cloudflare rejected the request (HTTP 400).")
    if status in (401, 403):
        raise CloudflareAIError(502, "Cloudflare authentication or permission failed (HTTP {}).".format(status))
    if status == 429:
        raise CloudflareAIError(503, "Cloudflare rate limit reached (HTTP 429).")
    if status >= 500:
        raise CloudflareAIError(502, "Cloudflare service error (HTTP {}).".format(status))
    if status >= 400:
        raise CloudflareAIError(502, "Cloudflare returned HTTP {}.".format(status))

    if invalid_json:
        raise CloudflareAIError(502, "Cloudflare returned invalid JSON.")
    if isinstance(body, dict) and body.get("success") is False:
        raise CloudflareAIError(502, "Cloudflare reported an unsuccessful AI request.")

    try:
        ai_output = parse_cloudflare_text(body)
        result = validate_ai_result(extract_json_response(ai_output))
    except CloudflareAIError:
        raise
    except (ValueError, TypeError, json.JSONDecodeError) as err:
        logger.warning("Cloudflare model response parsing failed (%s)", type(err).__name__)
        raise CloudflareAIError(
            502,
            "Cloudflare returned HTTP {} but its successful response could not be interpreted: {}".format(status, err),
        ) from err

    return result


@app.get("/")
async def root():
    return {
        "status": "success",
        "message": "Oral Image Analysis API is running",
        "model": MODEL,
        "provider": "cloudflare",
        "version": "1.2.0",
    }


@app.get("/health")
async def health():
    configured = credentials_configured()
    return {
        "status": "healthy",
        "model": MODEL,
        "service": "oral-image-analysis",
        "provider": "cloudflare",
        "credentials_configured": configured,
    }


@app.post("/api/analyze-oral-image")
async def analyze_oral_image(file: UploadFile = File(...)):
    logger.info("Received image: %s", file.filename)

    allowed_types = ["image/jpeg", "image/png", "image/webp"]
    if file.content_type and file.content_type not in allowed_types:
        raise HTTPException(status_code=400, detail="Only JPG, PNG and WEBP images are allowed.")

    try:
        image_bytes = await file.read()
        if not image_bytes:
            raise HTTPException(status_code=400, detail="Uploaded image is empty.")
        if len(image_bytes) > 10 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Maximum image size is 10 MB.")

        try:
            image = Image.open(io.BytesIO(image_bytes))
            image.verify()
            image = Image.open(io.BytesIO(image_bytes))
            image.load()
        except (UnidentifiedImageError, OSError):
            raise HTTPException(status_code=400, detail="Invalid or corrupted image.")

        if image.format and image.format.upper() not in ("JPEG", "JPG", "PNG", "WEBP"):
            raise HTTPException(status_code=400, detail="Only JPG, PNG and WEBP images are allowed.")

        image = image.convert("RGB")
        image_buffer = io.BytesIO()
        image.save(image_buffer, format="JPEG", quality=90)
        image_data = image_buffer.getvalue()

        logger.info("Image validated successfully. Size: %s bytes", len(image_data))

        result = analyze_with_cloudflare(image_data)

        logger.info("Analysis completed. Classification: %s", result["classification"])
        return {
            "status": "success",
            "filename": file.filename,
            "model": MODEL,
            "provider": "cloudflare",
            "result": result,
            "disclaimer": (
                "This is an AI-assisted preliminary visual screening result, not a medical diagnosis. "
                "It cannot confirm or rule out oral cancer or any disease. "
                "A Medical Officer must independently review the photograph before any clinical decision."
            ),
        }

    except HTTPException:
        raise
    except CloudflareAIError as err:
        logger.error("Cloudflare analysis failed: %s", err.detail)
        raise HTTPException(status_code=err.status_code, detail=err.detail)
    except Exception:
        logger.exception("Oral image analysis failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to analyze image. Please check the server logs.",
        )
    finally:
        await file.close()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=int(os.getenv("PORT", "8000")),
        reload=True,
    )
