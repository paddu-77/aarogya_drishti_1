// OTP SMS delivery. Provider is chosen with SMS_PROVIDER in backend/.env:
//   msg91  -> MSG91_AUTH_KEY, MSG91_TEMPLATE_ID (DLT-approved flow template), optional MSG91_OTP_VAR (default "otp")
//   twilio -> TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
// Without a configured provider, patient OTP login is unavailable unless development mode is on
// (PATIENT_OTP_DEV_MODE=true and NODE_ENV is not "production"), in which case the OTP is returned
// to the client and clearly labelled as a test OTP. Development mode is ignored in production.

function providerName() { return (process.env.SMS_PROVIDER || "").trim().toLowerCase(); }

function isDevMode() {
  return process.env.NODE_ENV !== "production" && process.env.PATIENT_OTP_DEV_MODE === "true";
}

function isConfigured() {
  const p = providerName();
  if (p === "msg91") return !!(process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID);
  if (p === "twilio") return !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM);
  return false;
}

function otpText(otp, minutes) {
  return "Your Aarogya Drishti login OTP is " + otp + ". It is valid for " + minutes + " minutes. Do not share it with anyone.";
}

async function sendViaMsg91(mobile, otp) {
  const recipient = { mobiles: "91" + mobile };
  recipient[process.env.MSG91_OTP_VAR || "otp"] = otp;
  const res = await fetch("https://control.msg91.com/api/v5/flow", {
    method: "POST",
    headers: { authkey: process.env.MSG91_AUTH_KEY, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({ template_id: process.env.MSG91_TEMPLATE_ID, short_url: "0", recipients: [recipient] }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("MSG91 responded with HTTP " + res.status);
}

async function sendViaTwilio(mobile, otp, minutes) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const auth = Buffer.from(sid + ":" + process.env.TWILIO_AUTH_TOKEN).toString("base64");
  const body = new URLSearchParams({ To: "+91" + mobile, From: process.env.TWILIO_FROM, Body: otpText(otp, minutes) });
  const res = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + encodeURIComponent(sid) + "/Messages.json", {
    method: "POST",
    headers: { Authorization: "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded" },
    body: body,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("Twilio responded with HTTP " + res.status);
}

// Returns { ok, error }. Never logs or returns the OTP itself.
async function sendOtp(mobile, otp, minutes) {
  try {
    const p = providerName();
    if (p === "msg91") await sendViaMsg91(mobile, otp);
    else if (p === "twilio") await sendViaTwilio(mobile, otp, minutes);
    else return { ok: false, error: "No SMS provider configured" };
    return { ok: true };
  } catch (err) {
    console.error("OTP SMS delivery failed:", err.message);
    return { ok: false, error: err.message };
  }
}

// Free-text reminder SMS. MSG91 in India requires a DLT-registered template per message type, so only Twilio is wired here.
async function sendText(mobile, text) {
  if (providerName() !== "twilio" || !isConfigured()) return { ok: false, error: "No SMS provider configured for free-text reminders (set SMS_PROVIDER=twilio)" };
  try {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const auth = Buffer.from(sid + ":" + process.env.TWILIO_AUTH_TOKEN).toString("base64");
    const res = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + encodeURIComponent(sid) + "/Messages.json", {
      method: "POST", headers: { Authorization: "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ To: "+91" + mobile, From: process.env.TWILIO_FROM, Body: text }), signal: AbortSignal.timeout(15000),
    });
    return res.ok ? { ok: true } : { ok: false, error: "SMS provider responded with HTTP " + res.status };
  } catch (err) {
    return { ok: false, error: "SMS provider unreachable" };
  }
}

module.exports = { providerName, isDevMode, isConfigured, sendOtp, sendText };
