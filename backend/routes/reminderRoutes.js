const router = require("express").Router();
const c = require("../controllers/reminderController");
const { authorize } = require("../middleware/auth");
const staff = authorize("NAVIGATOR", "MEDICAL_OFFICER", "HEALTH_WORKER");
router.get("/preview", staff, c.preview);
router.get("/", staff, c.listReminders);
router.post("/", staff, c.sendReminder);
module.exports = router;
