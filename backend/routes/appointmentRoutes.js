const router = require("express").Router();
const c = require("../controllers/appointmentController");
const { authorize, CLINICAL_ROLES } = require("../middleware/auth");
const clinical = authorize.apply(null, CLINICAL_ROLES);
router.get("/", clinical, c.listAppointments);
router.get("/slots", clinical, c.availableSlots);
router.post("/", clinical, c.createAppointment);
router.put("/:id", clinical, c.updateAppointment);
module.exports = router;
