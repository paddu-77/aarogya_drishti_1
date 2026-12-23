const router = require("express").Router();
const c = require("../controllers/filesController");
const { authenticate } = require("../middleware/auth");
router.get("/sign", authenticate, c.sign);
router.get("/serve/:resource", c.serve);
module.exports = router;
