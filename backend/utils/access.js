// Patient-level access scope for staff (least privilege):
//   HEALTH_WORKER  -> patients of their own PHC
//   SPECIALIST     -> only patients referred to them (assigned-care relationship)
//   NAVIGATOR      -> patients assigned to them (a follow-up task or a referral), plus patients of their own PHC
//                     with an open, not-yet-assigned follow-up task (the claim queue)
//   MEDICAL_OFFICER-> all patients (case review across PHCs)
//   DISTRICT_ADMIN -> no identifiable patient data (blocked at route level)
const { query } = require("../config/db");

// Returns an SQL condition for the patients alias (default "p"); pushes its parameters into params
function scopeSql(user, params, alias) {
  const p = alias || "p";
  if (user.role === "HEALTH_WORKER") {
    if (!user.phc) return " AND FALSE";
    params.push(user.phc);
    return " AND " + p + ".phc = $" + params.length;
  }
  if (user.role === "SPECIALIST") {
    params.push(user.id);
    return " AND (EXISTS (SELECT 1 FROM referrals rs WHERE rs.patient_id=" + p + ".id AND rs.specialist_id=$" + params.length + ")" +
      " OR EXISTS (SELECT 1 FROM appointments aps WHERE aps.patient_id=" + p + ".id AND aps.specialist_id=$" + params.length + "))";
  }
  if (user.role === "NAVIGATOR") {
    params.push(user.id);
    const idx = params.length;
    let unassigned = "FALSE";
    if (user.phc) {
      params.push(user.phc);
      unassigned = "(EXISTS (SELECT 1 FROM navigation_tasks nu WHERE nu.patient_id=" + p + ".id AND nu.navigator_id IS NULL AND nu.status IN ('OPEN','IN_PROGRESS'))" +
        " AND " + p + ".phc = $" + params.length + ")";
    }
    return " AND (EXISTS (SELECT 1 FROM navigation_tasks nt WHERE nt.patient_id=" + p + ".id AND nt.navigator_id=$" + idx + ")" +
      " OR EXISTS (SELECT 1 FROM referrals rn WHERE rn.patient_id=" + p + ".id AND rn.navigator_id=$" + idx + ")" +
      " OR " + unassigned + ")";
  }
  if (user.role === "MEDICAL_OFFICER") return "";
  return " AND FALSE";
}

async function canAccessPatient(user, patientId) {
  const id = parseInt(patientId, 10);
  if (!id) return false;
  const params = [id];
  const r = await query("SELECT p.id FROM patients p WHERE p.id = $1" + scopeSql(user, params, "p"), params);
  return r.rows.length > 0;
}

module.exports = { scopeSql, canAccessPatient };
