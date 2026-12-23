const router = require("express").Router();
const c = require("../controllers/patientAuthController");
router.get("/config", c.getConfig);
router.post("/send-otp", c.sendOtp);
router.post("/verify-otp", c.verifyOtp);
router.post("/select-profile", c.selectProfile);
module.exports = router;
