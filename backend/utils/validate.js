// Simple validation helpers used by controllers
function requireFields(body, fields) {
  const missing = fields.filter(function (f) {
    return body[f] === undefined || body[f] === null || String(body[f]).trim() === "";
  });
  return missing.length ? "Missing required fields: " + missing.join(", ") : null;
}

// Creates an error with an HTTP status code that errorHandler understands
function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}
module.exports = { requireFields, httpError };
