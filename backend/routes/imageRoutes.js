const router = require("express").Router();
const c = require("../controllers/screeningController");
const { authorize, CLINICAL_ROLES } = require("../middleware/auth");
router.get("/:imageId/file", authorize.apply(null, CLINICAL_ROLES), c.getImageFile);
router.delete("/:imageId", authorize("HEALTH_WORKER", "MEDICAL_OFFICER"), c.deleteImage);
module.exports = router;
