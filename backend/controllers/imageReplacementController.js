const fs = require("fs");
const { pool, query } = require("../config/db");
const { auditReq, auditAccess, auditInTransaction } = require("../utils/audit");
const { inspectImage } = require("../utils/imageQuality");
const imageInspect = require("../utils/imageInspect");
const { missingConsents, missingResponse } = require("../utils/consent");
const { canAccessPatient } = require("../utils/access");

const REASONS = ["BLURRED", "POOR_LIGHTING", "INCORRECT_ANGLE", "ORAL_REGION_NOT_VISIBLE", "WRONG_IMAGE", "INCOMPLETE_IMAGE", "OTHER"];
const BLOCKING_FLAGS = ["BLURRED", "TOO_DARK", "OVEREXPOSED", "GLARE", "RESOLUTION_TOO_LOW", "RESOLUTION_TOO_HIGH", "ASPECT_RATIO_INVALID", "UNREADABLE"];
function removeUpload(file) {
  if (file && fs.existsSync(file.path)) fs.unlinkSync(file.path);
}
function intId(value) { return parseInt(value, 10) || 0; }
function roleUser(req) { return req.user.role === "PATIENT" ? null : req.user.id; }
function patientAccount(req) { return req.user.role === "PATIENT" ? req.user.id : null; }
function imagePayload(info, sha256) {
  return {
    type: info.type, width: info.width, height: info.height,
    sha256: sha256,
    metrics: info.metrics, flags: info.flags, orientation: info.orientation,
  };
}

async function loadAssignedReferral(req, referralId) {
  const result = await query(
    "SELECT id, patient_id, screening_id, specialist_id FROM referrals WHERE id=$1 AND specialist_id=$2",
    [intId(referralId), req.user.id]);
  return result.rows[0] || null;
}

async function addHistory(client, req, requestId, status, reason, otherReason, instructions, imageId) {
  await client.query(
    `INSERT INTO image_replacement_events
       (request_id,status,actor_user_id,actor_patient_account_id,reason,other_reason,patient_instructions,replacement_image_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [requestId, status, roleUser(req), patientAccount(req), reason || null, otherReason || null, instructions || null, imageId || null]);
}

async function createRequest(req, res, next) {
  const b = req.body || {};
  const reason = String(b.reason || "");
  const instructions = typeof b.patient_instructions === "string" ? b.patient_instructions.trim() : "";
  const otherReason = typeof b.other_reason === "string" ? b.other_reason.trim() : "";
  if (!REASONS.includes(reason) || !instructions || instructions.length > 1000 ||
      (reason === "OTHER" && (!otherReason || otherReason.length > 300))) {
    return res.status(400).json({ code: "INVALID_IMAGE_REQUEST", message: "Choose a reason and enter patient-facing instructions" });
  }
  const client = await pool.connect();
  try {
    const isMedicalOfficer = req.user.role === "MEDICAL_OFFICER";
    let referral = null;
    let screening;
    if (isMedicalOfficer) {
      const result = await query("SELECT id,patient_id FROM screenings WHERE id=$1", [intId(req.params.id)]);
      screening = result.rows[0];
      if (!screening || !(await canAccessPatient(req.user, screening.patient_id))) {
        return res.status(404).json({ message: "Screening not found" });
      }
    } else {
      referral = await loadAssignedReferral(req, req.params.id);
      if (!referral || !referral.screening_id) return res.status(404).json({ message: "Assigned screening referral not found" });
      screening = { id: referral.screening_id, patient_id: referral.patient_id };
    }
    const imageResult = await client.query(
      "SELECT id, patient_id, screening_id, oral_view, body_site FROM images WHERE id=$1",
      [intId(b.original_image_id)]);
    const image = imageResult.rows[0];
    if (!image || image.patient_id !== screening.patient_id || image.screening_id !== screening.id) {
      return res.status(404).json({ message: "Image not found for this screening" });
    }

    await client.query("BEGIN");
    const inserted = await client.query(
      `INSERT INTO image_replacement_requests
        (patient_id,screening_id,referral_id,original_image_id,specialist_id,requested_by_user_id,reason,other_reason,patient_instructions)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [screening.patient_id, screening.id, referral ? referral.id : null, image.id,
        isMedicalOfficer ? null : req.user.id, req.user.id, reason, reason === "OTHER" ? otherReason : null, instructions]);
    const request = inserted.rows[0];
    await addHistory(client, req, request.id, request.status, reason, otherReason, instructions, null);
    await auditInTransaction(client, req, "IMAGE_REPLACEMENT_REQUESTED", "image_replacement_requests", request.id,
      { referral_id: referral ? referral.id : null, screening_id: screening.id, original_image_id: image.id, reason: reason });
    await client.query("COMMIT");
    res.status(201).json(request);
  } catch (err) {
    await client.query("ROLLBACK");
    next(err);
  } finally { client.release(); }
}

async function listForReferral(req, res, next) {
  try {
    const referral = await loadAssignedReferral(req, req.params.id);
    if (!referral) return res.status(404).json({ message: "Assigned referral not found" });
    const [result, images] = await Promise.all([
      query(
      `SELECT q.id,q.patient_id,q.screening_id,q.referral_id,q.original_image_id,q.specialist_id,q.reason,q.other_reason,
         q.patient_instructions,q.status,q.replacement_image_id,q.accepted_by,q.accepted_at,q.created_at,q.updated_at,
         COALESCE((SELECT json_agg(json_build_object('id',e.id,'status',e.status,'reason',e.reason,
           'other_reason',e.other_reason,'patient_instructions',e.patient_instructions,'replacement_image_id',e.replacement_image_id,'created_at',e.created_at)
           ORDER BY e.created_at) FROM image_replacement_events e WHERE e.request_id=q.id),'[]'::json) AS history
       FROM image_replacement_requests q WHERE q.referral_id=$1 ORDER BY q.created_at DESC`, [referral.id]),
      query(`SELECT id,oral_view,body_site,quality_status,created_at FROM images
        WHERE screening_id=$1 AND replacement_request_id IS NULL ORDER BY id`, [referral.screening_id]),
    ]);
    await auditAccess(req, referral.patient_id, "image-replacement-requests");
    res.json({ requests: result.rows, images: images.rows });
  } catch (err) { next(err); }
}

async function patientList(req, res, next) {
  try {
    const result = await query(
      `SELECT q.id,q.screening_id,s.screening_date,q.original_image_id,q.reason,q.other_reason,q.patient_instructions,q.status,
         q.replacement_image_id,q.created_at,q.updated_at,q.accepted_at,
         COALESCE((SELECT e.created_at FROM image_replacement_events e WHERE e.request_id=q.id
           AND e.status IN ('IMAGE_REQUESTED','ANOTHER_IMAGE_REQUIRED') ORDER BY e.created_at DESC LIMIT 1),q.created_at) AS request_date,
         doctor.full_name AS requesting_doctor_name,
         COALESCE((SELECT json_agg(json_build_object('status',e.status,'reason',e.reason,
           'other_reason',e.other_reason,'patient_instructions',e.patient_instructions,'replacement_image_id',e.replacement_image_id,'created_at',e.created_at)
           ORDER BY e.created_at) FROM image_replacement_events e WHERE e.request_id=q.id),'[]'::json) AS history
       FROM image_replacement_requests q
       JOIN screenings s ON s.id=q.screening_id
       JOIN users doctor ON doctor.id=q.requested_by_user_id
       WHERE q.patient_id=$1 ORDER BY q.created_at DESC`,
      [req.user.patient_id]);
    res.json(result.rows);
  } catch (err) { next(err); }
}

async function patientGet(req, res, next) {
  try {
    const requestId = intId(req.params.requestId);
    const result = await query(
      `SELECT q.id,q.patient_id,q.screening_id,s.screening_date,q.original_image_id,q.reason,q.other_reason,q.patient_instructions,q.status,
         q.replacement_image_id,q.created_at,q.updated_at,q.accepted_at,
         COALESCE((SELECT e.created_at FROM image_replacement_events e WHERE e.request_id=q.id
           AND e.status IN ('IMAGE_REQUESTED','ANOTHER_IMAGE_REQUIRED') ORDER BY e.created_at DESC LIMIT 1),q.created_at) AS request_date,
         doctor.full_name AS requesting_doctor_name,
         COALESCE((SELECT json_agg(json_build_object('status',e.status,'reason',e.reason,
           'other_reason',e.other_reason,'patient_instructions',e.patient_instructions,'replacement_image_id',e.replacement_image_id,'created_at',e.created_at)
           ORDER BY e.created_at) FROM image_replacement_events e WHERE e.request_id=q.id),'[]'::json) AS history
       FROM image_replacement_requests q
       JOIN screenings s ON s.id=q.screening_id
       JOIN users doctor ON doctor.id=q.requested_by_user_id
       WHERE q.id=$1 AND q.patient_id=$2`,
      [requestId, req.user.patient_id]);
    if (!result.rows[0]) return res.status(404).json({ message: "Image replacement request not found" });
    await auditAccess(req, req.user.patient_id, "image-replacement:" + requestId);
    res.json(result.rows[0]);
  } catch (err) { next(err); }
}

async function submitReplacement(req, res, next) {
  try {
    const requestId = intId(req.params.requestId);
    const existing = await query(
      `SELECT q.*, i.oral_view, i.body_site FROM image_replacement_requests q
       JOIN images i ON i.id=q.original_image_id WHERE q.id=$1 AND q.patient_id=$2`,
      [requestId, req.user.patient_id]);
    const request = existing.rows[0];
    if (!request) { removeUpload(req.file); return res.status(404).json({ message: "Image replacement request not found" }); }
    if (!["IMAGE_REQUESTED", "ANOTHER_IMAGE_REQUIRED"].includes(request.status)) {
      removeUpload(req.file);
      return res.status(409).json({ code: "REPLACEMENT_NOT_ALLOWED", message: "This image request is not awaiting a replacement" });
    }
    if (!req.file) return res.status(400).json({ message: "Please attach a JPG or PNG image" });
    const missing = await missingConsents(req.user.patient_id, ["ORAL_PHOTOGRAPHY"]);
    if (missing.length) { removeUpload(req.file); return missingResponse(res, missing); }
    const buffer = await fs.promises.readFile(req.file.path);
    const base = imageInspect.inspect(buffer, req.file.mimetype);
    const quality = await inspectImage(buffer, req.file.mimetype);
    if (base.fatal || quality.fatal) {
      removeUpload(req.file);
      const flags = Array.from(new Set((base.flags || []).concat(quality.flags || [])));
      await auditReq(req, "REJECT", "image_replacement_requests", requestId, { reason: "IMAGE_INVALID", flags: flags });
      return res.status(400).json({ code: "IMAGE_INVALID", flags: flags, message: quality.fatal || base.fatal });
    }
    if (quality.flags.some(function (flag) { return BLOCKING_FLAGS.includes(flag); })) {
      removeUpload(req.file);
      await auditReq(req, "REJECT", "image_replacement_requests", requestId, { reason: "IMAGE_NOT_SUITABLE", flags: quality.flags, metrics: quality.metrics });
      return res.status(422).json({ code: "IMAGE_NOT_SUITABLE", quality_status: "POOR", flags: quality.flags, metrics: quality.metrics,
        message: "Image quality is not suitable. Please capture a clearer image." });
    }

    const fileData = imagePayload(quality, base.sha256);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query("SELECT status FROM image_replacement_requests WHERE id=$1 AND patient_id=$2 FOR UPDATE",
        [requestId, req.user.patient_id]);
      if (!locked.rows[0] || !["IMAGE_REQUESTED", "ANOTHER_IMAGE_REQUIRED"].includes(locked.rows[0].status)) {
        await client.query("ROLLBACK");
        removeUpload(req.file);
        return res.status(409).json({ code: "REPLACEMENT_NOT_ALLOWED", message: "This image request is not awaiting a replacement" });
      }
      const inserted = await client.query(
        `INSERT INTO images (screening_id,patient_id,oral_view,file_name,mime_type,file_size,quality_status,quality_notes,uploaded_by,
          sha256,width,height,quality_flags,body_site,replacement_request_id)
         VALUES ($1,$2,$3,$4,$5,$6,'ACCEPTABLE',$7,NULL,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [request.screening_id, req.user.patient_id, request.oral_view, req.file.filename, fileData.type, req.file.size,
          "sharpness=" + quality.metrics.sharpness + ", brightness=" + quality.metrics.brightness + ", glare=" + quality.metrics.glare_pct + "%",
          fileData.sha256, quality.width, quality.height,
          JSON.stringify({ flags: quality.flags, metrics: quality.metrics, orientation: quality.orientation, checked_by: ["server"] }),
          request.body_site, requestId]);
      const imageId = inserted.rows[0].id;
      await client.query(
        "UPDATE image_replacement_requests SET replacement_image_id=$1,status='REPLACEMENT_SUBMITTED',updated_at=NOW() WHERE id=$2",
        [imageId, requestId]);
      await addHistory(client, req, requestId, "REPLACEMENT_SUBMITTED", request.reason, request.other_reason, request.patient_instructions, imageId);
      await auditInTransaction(client, req, "IMAGE_REPLACEMENT_SUBMITTED", "image_replacement_requests", requestId,
        { screening_id: request.screening_id, original_image_id: request.original_image_id, replacement_image_id: imageId });
      await auditInTransaction(client, req, "IMAGE_VALIDATED", "images", imageId,
        { screening_id: request.screening_id, quality_status: "ACCEPTABLE", flags: quality.flags, metrics: quality.metrics });
      await auditInTransaction(client, req, "UPLOAD", "images", imageId,
        { screening_id: request.screening_id, replacement_request_id: requestId, quality_status: "ACCEPTABLE" });
      await client.query("COMMIT");
      res.status(201).json({ id: imageId, request_id: requestId, status: "REPLACEMENT_SUBMITTED", quality_status: "ACCEPTABLE" });
    } catch (err) {
      await client.query("ROLLBACK");
      removeUpload(req.file);
      throw err;
    } finally { client.release(); }
  } catch (err) { removeUpload(req.file); next(err); }
}

async function reviewReplacement(req, res, next, accept) {
  const requestId = intId(req.params.requestId);
  const b = req.body || {};
  const reason = accept ? null : String(b.reason || "");
  const instructions = accept ? null : (typeof b.patient_instructions === "string" ? b.patient_instructions.trim() : "");
  if (!accept && (!REASONS.includes(reason) || !instructions || instructions.length > 1000 ||
      (reason === "OTHER" && !(typeof b.other_reason === "string" && b.other_reason.trim().length <= 300 && b.other_reason.trim())))) {
    return res.status(400).json({ code: "INVALID_IMAGE_REQUEST", message: "Choose a reason and enter patient-facing instructions" });
  }
  const client = await pool.connect();
  try {
    const isMedicalOfficer = req.user.role === "MEDICAL_OFFICER" && req.params.screeningId !== undefined;
    let referral = null;
    let screeningId;
    if (isMedicalOfficer) {
      const screen = await query("SELECT id,patient_id FROM screenings WHERE id=$1", [intId(req.params.screeningId)]);
      if (!screen.rows[0] || !(await canAccessPatient(req.user, screen.rows[0].patient_id))) {
        return res.status(404).json({ message: "Screening not found" });
      }
      screeningId = screen.rows[0].id;
    } else {
      referral = await loadAssignedReferral(req, req.params.id);
      if (!referral) return res.status(404).json({ message: "Assigned referral not found" });
      screeningId = referral.screening_id;
    }
    await client.query("BEGIN");
    const found = await client.query(
      "SELECT * FROM image_replacement_requests WHERE id=$1 AND screening_id=$2 AND ($3::int IS NULL OR referral_id=$3) FOR UPDATE",
      [requestId, screeningId, referral ? referral.id : null]);
    const request = found.rows[0];
    if (!request) { await client.query("ROLLBACK"); return res.status(404).json({ message: "Image replacement request not found" }); }
    if (request.status !== "REPLACEMENT_SUBMITTED") {
      await client.query("ROLLBACK");
      return res.status(409).json({ code: "REPLACEMENT_NOT_SUBMITTED", message: "Only a submitted replacement can be reviewed" });
    }
    const status = accept ? "IMAGE_ACCEPTED" : "ANOTHER_IMAGE_REQUIRED";
    await client.query(
      `UPDATE image_replacement_requests SET status=$1,
       reason=COALESCE($2,reason),other_reason=CASE WHEN $2='OTHER' THEN $3 ELSE CASE WHEN $2 IS NULL THEN other_reason ELSE NULL END END,
       patient_instructions=COALESCE($4,patient_instructions),accepted_by=$5,accepted_at=$6,updated_at=NOW() WHERE id=$7`,
      [status, reason, accept ? null : (reason === "OTHER" ? String(b.other_reason).trim() : null), instructions,
        accept ? req.user.id : null, accept ? new Date() : null, requestId]);
    await addHistory(client, req, requestId, status, reason || request.reason,
      reason === "OTHER" ? String(b.other_reason).trim() : accept ? request.other_reason : null,
      instructions || request.patient_instructions, request.replacement_image_id);
    await auditInTransaction(client, req, accept ? "IMAGE_REPLACEMENT_ACCEPTED" : "IMAGE_REPLACEMENT_REJECTED",
      "image_replacement_requests", requestId,
      { referral_id: referral ? referral.id : null, screening_id: request.screening_id, replacement_image_id: request.replacement_image_id, status: status });
    await client.query("COMMIT");
    res.json({ id: requestId, status: status });
  } catch (err) {
    await client.query("ROLLBACK");
    next(err);
  } finally { client.release(); }
}

async function acceptReplacement(req, res, next) { return reviewReplacement(req, res, next, true); }
async function requestAnother(req, res, next) { return reviewReplacement(req, res, next, false); }

async function acceptScreeningReplacement(req, res, next) { return reviewReplacement(req, res, next, true); }
async function requestAnotherScreeningImage(req, res, next) { return reviewReplacement(req, res, next, false); }

async function createMedicalOfficerRequest(client, req, screeningId, imageRequest) {
  const b = imageRequest || {};
  const latest = await client.query(
    "SELECT id,patient_id,screening_id FROM images WHERE screening_id=$1 AND replacement_request_id IS NULL ORDER BY id DESC LIMIT 1",
    [screeningId]);
  const image = latest.rows[0];
  if (!image) return null;
  const imageId = intId(b.original_image_id) || image.id;
  const selected = await client.query(
    "SELECT id,patient_id,screening_id FROM images WHERE id=$1 AND screening_id=$2 AND patient_id=$3 AND replacement_request_id IS NULL",
    [imageId, screeningId, image.patient_id]);
  if (!selected.rows[0]) throw Object.assign(new Error("Select an original image from this screening"), { status: 400 });
  const reason = REASONS.includes(b.reason) ? b.reason : "OTHER";
  const otherReason = reason === "OTHER"
    ? (typeof b.other_reason === "string" && b.other_reason.trim() ? b.other_reason.trim().slice(0, 300) : "A clearer photograph is required.")
    : null;
  const instructions = typeof b.patient_instructions === "string" && b.patient_instructions.trim()
    ? b.patient_instructions.trim().slice(0, 1000)
    : "Please capture a clear replacement photograph of the requested oral area.";
  const inserted = await client.query(
    `INSERT INTO image_replacement_requests
      (patient_id,screening_id,referral_id,original_image_id,specialist_id,requested_by_user_id,reason,other_reason,patient_instructions)
     VALUES ($1,$2,NULL,$3,NULL,$4,$5,$6,$7) RETURNING *`,
    [image.patient_id, screeningId, imageId, req.user.id, reason, otherReason, instructions]);
  const request = inserted.rows[0];
  await addHistory(client, req, request.id, request.status, reason, otherReason, instructions, null);
  await auditInTransaction(client, req, "IMAGE_REPLACEMENT_REQUESTED", "image_replacement_requests", request.id,
    { screening_id: screeningId, original_image_id: imageId, reason: reason, requested_by_role: "MEDICAL_OFFICER" });
  return request;
}

module.exports = {
  createRequest, listForReferral, patientList, patientGet, submitReplacement, acceptReplacement, requestAnother,
  acceptScreeningReplacement, requestAnotherScreeningImage, createMedicalOfficerRequest,
};
