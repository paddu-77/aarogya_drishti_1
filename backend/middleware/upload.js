// Multer configuration: oral images (jpg/png) and reports (pdf/jpg/png)
const multer = require("multer");
const path = require("path");

const storage = multer.diskStorage({
  destination: path.join(__dirname, "../uploads"),
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, Date.now() + "-" + Math.round(Math.random() * 1e6) + ext);
  },
});

function makeFilter(allowed) {
  return function (req, file, cb) {
    if (allowed.includes(file.mimetype)) cb(null, true);
    else {
      const err = new Error("Invalid file type. Allowed: " + allowed.join(", "));
      err.status = 400;
      cb(err);
    }
  };
}

const imageUpload = multer({
  storage: storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
  fileFilter: makeFilter(["image/jpeg", "image/png"]),
});

const reportUpload = multer({
  storage: storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: makeFilter(["application/pdf", "image/jpeg", "image/png"]),
});

module.exports = { imageUpload, reportUpload };
