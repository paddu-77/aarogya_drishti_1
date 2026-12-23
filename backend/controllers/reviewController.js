const { query, pool } = require("../config/db");
const { auditInTransaction } = require("../utils/audit");
const { canAccessPatient } = require("../utils/access");
const imageReplacement = require("./imageReplacementController");

// POST /api/screenings/:id/review  (Medical Officer only). Review row and screening status are written in one transaction.
async function createReview(req, res, next) {
  let client;
  try {
    const b = req.body;
    const decisions = ["AGREE_WITH_AI","DISAGREE_WITH_AI","RECAPTURE","DEFER","NO_AI_REVIEWED","APPROVE","REJECT","REQUEST_ADDITIONAL_IMAGES"];
    if (!decisions.includes(b.decision)) return res.status(400).json({ message: "Select a review decision" });
    const reason = String(b.decision_reason || b.reason || "").trim();
    if (!reason) return res.status(400).json({ code: "REASON_REQUIRED", message: "Enter a reason for this clinical decision" });
    if (typeof b.signed_name !== "string" || !b.signed_name.trim()) return res.status(400).json({ message: "Type your name to sign the review" });
    const s = await query("SELECT * FROM screenings WHERE id=$1", [req.params.id]);
    if (!s.rows[0] || !(await canAccessPatient(req.user, s.rows[0].patient_id))) return res.status(404).json({ message: "Screening not found" });
    // Agree/disagree only make sense if a successful AI analysis exists
    if (b.decision === "AGREE_WITH_AI" || b.decision === "DISAGREE_WITH_AI") {
      const ai = await query("SELECT 1 FROM ai_analyses WHERE screening_id=$1 AND status='SUCCESS'", [req.params.id]);
      if (!ai.rows.length) return res.status(400).json({ message: "No successful AI result exists. Use 'Reviewed without AI'" });
    }
    const newStatus = ["RECAPTURE", "REQUEST_ADDITIONAL_IMAGES"].includes(b.decision) ? "RECAPTURE_REQUESTED" :
      b.decision === "DEFER" ? "DEFERRED" : b.decision === "REJECT" ? "REJECTED" : "REVIEWED";
    client = await pool.connect();
    await client.query("BEGIN");
    const locked = await client.query("SELECT id, patient_id FROM screenings WHERE id=$1 FOR UPDATE", [s.rows[0].id]);
    if (!locked.rows[0] || !(await canAccessPatient(req.user, locked.rows[0].patient_id))) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "Screening not found" });
    }
    const r = await client.query(
      "INSERT INTO clinical_reviews (screening_id,medical_officer_id,patient_id,reviewer_role,decision,decision_reason,clinical_impression,observations,notes,is_urgent,signed_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *",
      [s.rows[0].id, req.user.id, s.rows[0].patient_id, req.user.role, b.decision, reason.slice(0, 2000),
        b.clinical_impression || null, b.observations || null, b.notes || null, !!b.is_urgent, b.signed_name.trim().slice(0, 120)]);
    await client.query("UPDATE screenings SET status=$1, updated_at=NOW() WHERE id=$2", [newStatus, s.rows[0].id]);
    if (b.decision === "APPROVE") {
      await client.query(
        `UPDATE ai_analyses SET patient_release_status='APPROVED',patient_approved_at=NOW(),patient_approved_by=$2,
         patient_approval_reason=$3 WHERE screening_id=$1 AND status='SUCCESS' AND patient_released_at IS NULL`,
        [s.rows[0].id, req.user.id, reason.slice(0, 2000)]);
    }
    const imageRequest = b.decision === "RECAPTURE"
        ? await imageReplacement.createMedicalOfficerRequest(client, req, s.rows[0].id, b.image_request)
        : null;
    await auditInTransaction(client, req, "CLINICAL_DECISION", "screenings", s.rows[0].id, { decision: b.decision, status: newStatus });
    await client.query("COMMIT");
    res.status(201).json(Object.assign({}, r.rows[0], { image_replacement_request: imageRequest }));
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(function () {});
    next(err);
  } finally {
    if (client) client.release();
  }
}
module.exports = { createReview };
