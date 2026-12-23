const router = require("express").Router();
const c = require("../controllers/outcomeController");
const { authorize, CLINICAL_ROLES } = require("../middleware/auth");
router.get("/", authorize.apply(null, CLINICAL_ROLES), c.listOutcomes);
// Only authorised clinicians record (simulated) diagnoses
router.post("/diagnoses", authorize("SPECIALIST", "MEDICAL_OFFICER"), c.addDiagnosis);
// Treatment linkage is tracked by clinicians and patient navigators
router.post("/treatments", authorize("SPECIALIST", "MEDICAL_OFFICER", "NAVIGATOR"), c.addTreatment);
router.put("/treatments/:id", authorize("SPECIALIST", "MEDICAL_OFFICER", "NAVIGATOR"), c.updateTreatment);
module.exports = router;
