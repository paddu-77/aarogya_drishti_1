import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import StatusBadge from "../components/StatusBadge";
import Modal from "../components/Modal";
import AppointmentForm from "../components/AppointmentForm";
import ReminderModal, { ReminderList, REMINDER_ROLES } from "../components/ReminderModal";
import SecureImage from "../components/SecureImage";
import { formatDate, formatDateTime } from "../services/labels";
import Icon from "../components/Icon";
import "./ReferralDetailPage.css";

// Stored in English; the label is translated
const INVESTIGATION_TYPES = ["Incisional biopsy", "Excisional biopsy", "Brush cytology", "Toluidine blue staining", "OPG X-ray", "CT scan"];
const DX_CATEGORIES = ["SCREEN_POSITIVE", "CLINICAL_SUSPICION", "CLINICIAN_ASSESSED_PRECANCER", "PATHOLOGY_CONFIRMED_MALIGNANCY", "NO_MALIGNANCY_ON_PATHOLOGY"];
const PATHOLOGY = ["PATHOLOGY_CONFIRMED_MALIGNANCY", "NO_MALIGNANCY_ON_PATHOLOGY"];
const TX_STATUSES = ["PLANNED", "REFERRED_FOR_TREATMENT", "STARTED", "COMPLETED", "DECLINED", "LOST_TO_FOLLOW_UP"];
const OPEN_APPT = ["REQUESTED", "CONFIRMED", "RESCHEDULED"];

function dateInput(value) { return value ? String(value).slice(0, 10) : ""; }
function hasReport(i) { return ["REPORT_RECEIVED", "CLINICIAN_REVIEWED"].includes(i.status) && !!(i.report_file || i.report_summary); }

// Referral details + specialist portal actions + printable bilingual slip
function ReferralDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { t, tv, language, changeLanguage } = useLang();
  const [data, setData] = useState(null);
  const [reminders, setReminders] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [status, setStatus] = useState("");
  const [assess, setAssess] = useState({ specialist_assessment: "", recommendation: "", reason: "" });
  const [editingAssessment, setEditingAssessment] = useState(false);
  const [hospitalRef, setHospitalRef] = useState("");
  const [consultNote, setConsultNote] = useState({ notes: "", outcome: "" });
  const [consultEdit, setConsultEdit] = useState(null);
  const [investigation, setInvestigation] = useState({ investigation_type: "Incisional biopsy", next_action: "" });
  const [dx, setDx] = useState({ category: "SCREEN_POSITIVE", investigation_id: "", summary: "" });
  const [tx, setTx] = useState({ diagnosis_id: "", status: "PLANNED", facility: "", started_on: "", completed_on: "", next_followup_date: "", notes: "" });
  const [txEdit, setTxEdit] = useState({});
  const [showAppt, setShowAppt] = useState(false);
  const [showReminder, setShowReminder] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [escalateNote, setEscalateNote] = useState("");
  const [escalateError, setEscalateError] = useState(null);
  const [printing, setPrinting] = useState(null);
  const [navigators, setNavigators] = useState([]);
  const [navChoice, setNavChoice] = useState("");
  const [imageReplacementData, setImageReplacementData] = useState({ requests: [], images: [] });
  const [imageReplacementError, setImageReplacementError] = useState(null);
  const [imageRequestModal, setImageRequestModal] = useState(null);
  const [imageRequestForm, setImageRequestForm] = useState({ original_image_id: "", reason: "BLURRED", other_reason: "", patient_instructions: "" });
  const role = user.role;
  useEffect(function () {
    if (user.role === "MEDICAL_OFFICER") api.get("/users/navigators").then(function (r) { setNavigators(r.data); }).catch(function () {});
  }, [user.role]);
  const canUpdate = ["MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"].includes(role);
  const canClinical = ["MEDICAL_OFFICER", "SPECIALIST"].includes(role);
  const canEscalate = ["NAVIGATOR", "MEDICAL_OFFICER"].includes(role);
  const canTreat = ["MEDICAL_OFFICER", "SPECIALIST", "NAVIGATOR"].includes(role);
  const canRemind = REMINDER_ROLES.includes(role);

  function load() {
    api.get("/referrals/" + id).then(function (r) {
      const ref = r.data.referral;
      setData(r.data);
      if (user.role === "SPECIALIST") {
        api.get("/referrals/" + id + "/image-replacements")
          .then(function (response) { setImageReplacementData(response.data); setImageReplacementError(null); })
          .catch(setImageReplacementError);
      } else setImageReplacementData({ requests: [], images: [] });
      setStatus(ref.status);
      setAssess({ specialist_assessment: ref.specialist_assessment || "", recommendation: ref.recommendation || "", reason: "" });
      setTx(function (cur) { return Object.assign({}, cur, { facility: cur.facility || ref.hospital_name }); });
      setTxEdit({});
      setReminders(r.data.reminders);
      // The full reminder rows (with the SMS provider note) come from /reminders for roles allowed to send them
      if (REMINDER_ROLES.includes(role)) {
        api.get("/reminders", { params: { patient_id: ref.patient_id } })
          .then(function (x) { setReminders(x.data.filter(function (m) { return m.referral_id === ref.id; })); }).catch(function () {});
      }
    }).catch(function (e) { setLoadError(e); });
  }
  useEffect(load, [id]);

  // Links such as /referrals/5#outcomes (from Diagnostics) scroll to the section once it is rendered
  const location = useLocation();
  const scrolledTo = useRef("");
  useEffect(function () {
    if (!data || !location.hash || scrolledTo.current === location.hash) return;
    const el = document.getElementById(location.hash.slice(1));
    if (el) { el.scrollIntoView({ behavior: "smooth", block: "start" }); scrolledTo.current = location.hash; }
  }, [data, location.hash]);

  // Bilingual slip: render in the chosen language, print, then restore the previous language.
  // One extra render (ready) is needed because the date locale is switched in the provider's effect.
  useEffect(function () {
    if (!printing) return undefined;
    if (!printing.ready) { setPrinting({ lang: printing.lang, ready: true }); return undefined; }
    const timer = setTimeout(function () { window.print(); }, 60);
    return function () { clearTimeout(timer); };
  }, [printing]);

  function printSlip(lang) {
    if (printing) return;
    const previous = language;
    function restore() {
      window.removeEventListener("afterprint", restore);
      changeLanguage(previous);
      setPrinting(null);
    }
    window.addEventListener("afterprint", restore);
    changeLanguage(lang);
    setPrinting({ lang: lang, ready: false });
  }

  async function run(where, action, okKey) {
    setFeedback(null);
    try { await action(); setFeedback({ where: where, key: okKey }); load(); return true; }
    catch (err) { setFeedback({ where: where, error: err }); return false; }
  }
  function fail(where, key) { setFeedback({ where: where, error: key }); }
  function show(where) {
    if (!feedback || feedback.where !== where) return null;
    if (feedback.error) return <p className="error-text" role="alert">{typeof feedback.error === "string" ? t(feedback.error) : errorMessage(feedback.error, t)}</p>;
    return <p className="success-text" role="status">{t(feedback.key)}</p>;
  }

  async function escalate(e) {
    e.preventDefault();
    if (!escalateNote.trim()) { setEscalateError("err.NOTE_REQUIRED"); return; }
    setEscalateError(null);
    try {
      await api.post("/referrals/" + id + "/escalate", { note: escalateNote.trim() });
      setEscalating(false); setEscalateNote(""); setFeedback({ where: "track", key: "wf.rd.escalated" }); load();
    } catch (err) { setEscalateError(err); }
  }

  function completeAssessment() {
    if (!assess.specialist_assessment.trim()) { fail("assess", "err.ASSESSMENT_REQUIRED"); return; }
    if (!assess.reason.trim()) { fail("assess", "err.REASON_REQUIRED"); return; }
    run("assess", function () { return api.post("/referrals/" + id + "/complete-assessment", assess); }, "wf.rd.assessmentCompleted")
      .then(function (ok) { if (ok) setEditingAssessment(false); });
  }
  function releaseReason() {
    const reason = window.prompt(t("resultReleaseReason"));
    return reason && reason.trim() ? reason.trim() : null;
  }
  function approveConsultation(consultation) {
    const reason = window.prompt(t("resultApprovalReason"));
    if (!reason || !reason.trim()) return;
    run("approve-consult-" + consultation.id, function () {
      return api.post("/consultations/" + consultation.id + "/approve", { reason: reason.trim() });
    }, "resultApproved");
  }
  function approveReferralResult() {
    const reason = window.prompt(t("resultApprovalReason"));
    if (!reason || !reason.trim()) return;
    run("approve-referral", function () {
      return api.post("/referrals/" + id + "/approve-result", { reason: reason.trim() });
    }, "resultApproved");
  }

  function openImageRequest(request) {
    setImageRequestForm({
      original_image_id: request ? "" : (imageReplacementData.images[0] ? String(imageReplacementData.images[0].id) : ""),
      reason: request ? "BLURRED" : "BLURRED", other_reason: "", patient_instructions: "",
    });
    setImageRequestModal(request ? { mode: "another", request: request } : { mode: "new" });
  }
  async function saveImageRequest(event) {
    event.preventDefault();
    const body = { reason: imageRequestForm.reason, other_reason: imageRequestForm.other_reason,
      patient_instructions: imageRequestForm.patient_instructions };
    const action = imageRequestModal.mode === "new"
      ? api.post("/referrals/" + id + "/image-replacements", Object.assign({}, body, { original_image_id: Number(imageRequestForm.original_image_id) }))
      : api.post("/referrals/" + id + "/image-replacements/" + imageRequestModal.request.id + "/request-another", body);
    try {
      await action;
      setImageRequestModal(null);
      setFeedback({ where: "image-replacement", key: imageRequestModal.mode === "new" ? "imgReplace.requestSaved" : "imgReplace.anotherRequested" });
      load();
    } catch (requestError) { setImageReplacementError(requestError); }
  }
  function acceptImageReplacement(request) {
    run("image-replacement", function () {
      return api.post("/referrals/" + id + "/image-replacements/" + request.id + "/accept", {});
    }, "imgReplace.accepted");
  }

  function addDiagnosis(e) {
    e.preventDefault();
    if (PATHOLOGY.includes(dx.category) && !dx.investigation_id) { fail("dx", "err.PATHOLOGY_REPORT_REQUIRED"); return; }
    run("dx", function () {
      return api.post("/outcomes/diagnoses", { patient_id: r.patient_id, referral_id: r.id, investigation_id: dx.investigation_id ? Number(dx.investigation_id) : null, category: dx.category, summary: dx.summary });
    }, "wf.dx.saved").then(function (ok) { if (ok) setDx({ category: "SCREEN_POSITIVE", investigation_id: "", summary: "" }); });
  }

  function addTreatment(e) {
    e.preventDefault();
    const body = { patient_id: r.patient_id, referral_id: r.id, diagnosis_id: tx.diagnosis_id ? Number(tx.diagnosis_id) : null, status: tx.status, facility: tx.facility,
      started_on: tx.started_on || null, completed_on: tx.completed_on || null, next_followup_date: tx.next_followup_date || null, notes: tx.notes };
    run("tx", function () { return api.post("/outcomes/treatments", body); }, tx.next_followup_date ? "wf.tx.savedFollowup" : "wf.tx.saved")
      .then(function (ok) { if (ok) setTx({ diagnosis_id: "", status: "PLANNED", facility: r.hospital_name, started_on: "", completed_on: "", next_followup_date: "", notes: "" }); });
  }

  function editOf(x) { return txEdit[x.id] || { status: x.status, next_followup_date: dateInput(x.next_followup_date) }; }
  function setEdit(x, field, value) { setTxEdit(Object.assign({}, txEdit, { [x.id]: Object.assign({}, editOf(x), { [field]: value }) })); }
  function updateTreatment(x) {
    const ed = editOf(x);
    const followupChanged = ed.next_followup_date && ed.next_followup_date !== dateInput(x.next_followup_date);
    run("tx", function () { return api.put("/outcomes/treatments/" + x.id, { status: ed.status, next_followup_date: ed.next_followup_date || null }); }, followupChanged ? "wf.tx.savedFollowup" : "wf.tx.updated");
  }

  if (loadError && !data) return <div className="card error-text">{errorMessage(loadError, t)}</div>;
  if (!data) return <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>;
  const r = data.referral;
  const escalatedOpen = r.escalated_at && !["COMPLETED", "CLOSED"].includes(r.status);
  const statusOptions = (role === "NAVIGATOR" ? [] : ["CREATED"]).concat(["ACCEPTED", "IN_PROGRESS"], role === "MEDICAL_OFFICER" ? ["CLOSED"] : []);
  if (!statusOptions.includes(r.status)) statusOptions.push(r.status);
  const openAppointments = data.appointments.filter(function (a) { return OPEN_APPT.includes(a.status); });
  const reportInvestigations = data.investigations.filter(hasReport);
  const dxInvestigations = PATHOLOGY.includes(dx.category) ? reportInvestigations : data.investigations;

  return (
    <div>
      <div className="page-head no-print">
        <div>
          <h1>{t("rd.title", { id: r.id })}</h1>
          <p className="rd-badges"><Link to={"/patients/" + r.patient_id}>{r.full_name}</Link> · {r.patient_code} · <StatusBadge value={r.status} /> <StatusBadge value={r.priority} label={tv("priority", r.priority)} />
            {r.is_overdue && <span className="badge badge-red">{t("wf.overdue")}</span>}
            {escalatedOpen && <span className="badge badge-amber">{t("wf.escalated")}</span>}
          </p>
        </div>
        <div className="row-actions">
          <button className="btn btn-outline" disabled={!!printing} onClick={function () { printSlip("en"); }}><Icon name="printer" size={16} />{t("wf.rd.printEn")}</button>
          <button className="btn btn-outline" disabled={!!printing} onClick={function () { printSlip("te"); }}><Icon name="printer" size={16} />{t("wf.rd.printTe")}</button>
          {canRemind && <button className="btn btn-outline" onClick={function () { setShowReminder(true); }}><Icon name="bell" size={16} />{t("wf.rem.send")}</button>}
          {canEscalate && <button className="btn btn-danger" onClick={function () { setEscalateError(null); setEscalating(true); }}><Icon name="alert" size={16} />{t("wf.escalate")}</button>}
          <button className="btn btn-primary" onClick={function () { setShowAppt(true); }}><Icon name="calendarPlus" size={16} />{t("rd.requestAppt")}</button>
        </div>
      </div>

      {/* Printable referral slip */}
      <div className="card referral-slip">
        <div className="slip-head"><div><h2>{t("rd.slipTitle")}</h2></div><strong>REF-{String(r.id).padStart(5, "0")}</strong></div>
        <div className="slip-grid">
          <div><span>{t("rd.patient")}</span><strong>{r.full_name} ({r.patient_code})</strong></div>
          <div><span>{t("village")}</span><strong>{r.village}</strong></div>
          <div><span>{t("mobile")}</span><strong>{r.mobile}</strong></div>
          <div><span>{t("rd.referralDate")}</span><strong>{formatDate(r.referral_date)}</strong></div>
          <div><span>{t("wf.rd.dueBy")}</span><strong>{formatDate(r.due_by)}</strong></div>
          <div><span>{t("rd.priority")}</span><strong>{tv("priority", r.priority)}</strong></div>
          <div><span>{t("rd.referredTo")}</span><strong>{r.hospital_name}</strong></div>
          <div><span>{t("rd.specialty")}</span><strong>{tv("specialty", r.specialty)}</strong></div>
          <div><span>{t("ref.specialist")}</span><strong>{r.specialist_name || t("ref.toBeAssigned")}</strong></div>
          <div className="span-all"><span>{t("ref.reason")}</span><strong>{r.reason}</strong></div>
          <div><span>{t("MEDICAL_OFFICER")}</span><strong>{r.officer_name}</strong></div>
          <div><span>{t("rd.screening")}</span><strong>{r.screening_id ? "#" + r.screening_id : "-"}</strong></div>
          <div><span>{t("wf.rd.hospitalRef")}</span><strong>{r.hospital_reference || "-"}</strong></div>
        </div>
        <p className="slip-note">{t("rd.slipNote")}</p>
        <p className="slip-note">{t("wf.rd.slipBring")}</p>
      </div>

      <div className="grid-2 no-print">
        <div className="card">
          <h3>{t("wf.rd.tracking")}</h3>
          <div className="info-list">
            <div><span>{t("wf.rd.dueBy")}</span><strong>{formatDate(r.due_by)} {r.is_overdue && <span className="badge badge-red">{t("wf.overdue")}</span>}</strong></div>
            <div><span>{t("wf.rd.hospitalConfirmed")}</span><strong>{r.hospital_confirmed_at ? formatDateTime(r.hospital_confirmed_at) : t("wf.rd.notConfirmed")}</strong></div>
            <div><span>{t("wf.rd.hospitalRef")}</span><strong>{r.hospital_reference || "-"}</strong></div>
            <div><span>{t("wf.rd.assessmentDone")}</span><strong>{r.assessment_completed_at ? formatDateTime(r.assessment_completed_at) : t("wf.rd.notYet")}</strong></div>
            <div><span>{t("co.navigator")}</span><strong>{r.navigator_name || t("co.noNavigator")}</strong></div>
          </div>
          {role === "MEDICAL_OFFICER" && !["COMPLETED", "CLOSED"].includes(r.status) && (
            <form className="rd-inline-form" onSubmit={function (e) {
              e.preventDefault();
              if (!navChoice) return;
              setFeedback(null);
              api.post("/referrals/" + id + "/assign-navigator", { navigator_id: Number(navChoice) })
                .then(function (x) { setFeedback({ where: "nav", key: "co.navigatorAssigned", n: x.data.tasks_moved }); setNavChoice(""); load(); })
                .catch(function (err) { setFeedback({ where: "nav", error: err }); });
            }}>
              <label className="field">{r.navigator_id ? t("co.reassignNavigator") : t("co.assignNavigator")}
                <select value={navChoice} onChange={function (e) { setNavChoice(e.target.value); }}>
                  <option value="">--</option>
                  {navigators.filter(function (n) { return n.id !== r.navigator_id; }).map(function (n) { return <option key={n.id} value={n.id}>{n.full_name}{n.phc ? " · " + n.phc : ""}</option>; })}
                </select></label>
              <button className="btn btn-outline btn-sm" disabled={!navChoice}>{t("save")}</button>
            </form>
          )}
          {feedback && feedback.where === "nav" && (feedback.error
            ? <p className="error-text" role="alert">{errorMessage(feedback.error, t)}</p>
            : <p className="success-text" role="status">{t(feedback.key, { n: feedback.n })}</p>)}
          {r.escalated_at && (
            <div className="alert alert-warn rd-escalation"><Icon name="alert" size={18} /><p><strong>{t("wf.rd.escalatedOn", { time: formatDateTime(r.escalated_at) })}</strong><br />{r.escalation_note}</p></div>
          )}
          {canUpdate && !r.hospital_confirmed_at && (
            <form className="rd-inline-form" onSubmit={function (e) { e.preventDefault(); run("track", function () { return api.post("/referrals/" + id + "/confirm-hospital", { hospital_reference: hospitalRef.trim() || undefined }); }, "wf.rd.hospitalConfirmedMsg").then(function (ok) { if (ok) setHospitalRef(""); }); }}>
              <label className="field">{t("wf.rd.hospitalRefOptional")}<input value={hospitalRef} maxLength={80} onChange={function (e) { setHospitalRef(e.target.value); }} /></label>
              <p className="muted rd-help">{t("wf.rd.confirmHelp")}</p>
              <div className="form-actions"><button className="btn btn-outline"><Icon name="checkCircle" size={16} />{t("wf.rd.confirmHospital")}</button></div>
            </form>
          )}
          {show("track")}
        </div>

        {canUpdate && (
          <form className="card" onSubmit={function (e) { e.preventDefault(); run("status", function () { return api.put("/referrals/" + id, { status: status }); }, "rd.updated"); }}>
            <h3>{t("rd.updateReferral")}</h3>
            <label className="field">{t("status")}<select value={status} onChange={function (e) { setStatus(e.target.value); }}>
              {statusOptions.map(function (s) { return <option key={s} value={s}>{tv("st", s)}</option>; })}</select></label>
            <p className="muted rd-help">{t("wf.rd.completeHint")}{role !== "MEDICAL_OFFICER" ? " " + t("wf.rd.closeHint") : ""}</p>
            {show("status")}
            <div className="form-actions"><button className="btn btn-primary">{t("update")}</button></div>
          </form>
        )}

        <div className="card">
          <h3>{t("rd.specialistAssessment")}</h3>
          {r.assessment_completed_at && !editingAssessment ? (
            <div>
              <p className="success-text">{t("wf.rd.assessmentCompletedOn", { time: formatDateTime(r.assessment_completed_at) })}</p>
              <p><strong>{t("ref.assessment")}:</strong> {r.specialist_assessment}</p>
              <p><strong>{t("rd.nextSteps")}:</strong> {r.recommendation || "-"}</p>
              <p className="muted">{t("resultStatus")}: {tv("st", r.patient_release_status)}</p>
              {canClinical && <button type="button" className="btn btn-ghost btn-sm" onClick={function () { setEditingAssessment(true); }}>{t("edit")}</button>}
              {r.patient_released_at ? <p className="muted">{t("patientReleased")}</p> : canClinical && r.patient_release_status !== "APPROVED" && (
                <button type="button" className="btn btn-outline btn-sm" onClick={approveReferralResult}>{t("approveResult")}</button>
              )}
              {r.patient_released_at ? null : canClinical && r.patient_release_status === "APPROVED" && (
                <button type="button" className="btn btn-outline btn-sm" onClick={function () {
                  if (window.confirm(t("confirmPatientRelease"))) {
                    const reason = releaseReason();
                    if (reason) run("release", function () {
                      return api.post("/referrals/" + id + "/release-to-patient", { reason: reason });
                    }, "patientReleased");
                  }
                }}>{t("releaseToPatient")}</button>
              )}
              {show("approve-referral")}
              {r.patient_release_status && <p className="muted">{t("resultStatus")}: {tv("st", r.patient_release_status)}</p>}
              {show("release")}
            </div>
          ) : canClinical ? (
            <form onSubmit={function (e) { e.preventDefault(); completeAssessment(); }}>
              <label className="field">{t("ref.assessment")} *<textarea rows="3" value={assess.specialist_assessment} onChange={function (e) { setAssess(Object.assign({}, assess, { specialist_assessment: e.target.value })); }} /></label>
              <label className="field">{t("rd.nextSteps")}<textarea rows="2" value={assess.recommendation} onChange={function (e) { setAssess(Object.assign({}, assess, { recommendation: e.target.value })); }} /></label>
              <label className="field">{t("resultEditReason")} *<textarea rows="2" value={assess.reason} onChange={function (e) { setAssess(Object.assign({}, assess, { reason: e.target.value })); }} /></label>
              <p className="muted rd-help">{t("wf.rd.assessmentHelp")}</p>
              {show("assess")}
              <div className="form-actions">
                <button type="button" className="btn btn-ghost" onClick={function () { run("assess", function () { return api.put("/referrals/" + id, assess); }, "wf.rd.draftSaved"); }}>{t("wf.rd.saveDraft")}</button>
                <button className="btn btn-primary"><Icon name="check" size={16} />{t("wf.rd.completeAssessment")}</button>
              </div>
            </form>
          ) : (
            <div>
              <p className="muted">{t("wf.rd.assessmentPending")}</p>
              {r.specialist_assessment && <p>{r.specialist_assessment}</p>}
            </div>
          )}
        </div>

        <div className="card">
          <h3>{t("rd.moNotes")}</h3>
          {data.reviews.length === 0 && <p className="muted">{t("rd.noReviewNotes")}</p>}
          {data.reviews.map(function (v) { return <div key={v.id} className="note-item"><StatusBadge value={v.decision} label={tv("decision", v.decision)} /> <small className="muted">{formatDateTime(v.created_at)}</small><p>{v.clinical_impression}</p><p>{v.observations}</p><p className="muted">{v.notes}</p></div>; })}
          {r.screening_id && <Link className="btn btn-ghost btn-sm" to={"/cases/" + r.screening_id}>{t("rd.openScreening", { id: r.screening_id })}</Link>}
        </div>

        <div className="card">
          <h3>{t("rd.consultHistory")}</h3>
          {data.consultations.length === 0 && <p className="muted">{t("ref.noConsultations")}</p>}
          {data.consultations.map(function (c) { return <div key={c.id} className="note-item">
            <small className="muted">{formatDateTime(c.created_at)} · {c.specialist_name}{c.is_demo_call ? " · " + t("ref.demoCall") : ""}</small>
            <p>{c.notes}</p>{c.outcome && <p><strong>{t("ref.outcome")}:</strong> {tv("outcome", c.outcome)}</p>}
            {c.patient_release_status && <p className="muted">{t("resultStatus")}: {tv("st", c.patient_release_status)}</p>}
            {canClinical && (role === "MEDICAL_OFFICER" || c.specialist_id === user.id) && (
            <div className="row-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={function () {
                setConsultEdit({ id: c.id, notes: c.notes || "", outcome: c.outcome || "", reason: "" });
              }}>{t("edit")}</button>
              {!c.patient_released_at && c.patient_release_status !== "APPROVED" && <button type="button" className="btn btn-outline btn-sm" onClick={function () { approveConsultation(c); }}>{t("approveResult")}</button>}
              {c.patient_released_at
                ? <span className="muted">{t("patientReleased")}</span>
                : c.patient_release_status === "APPROVED" && <button type="button" className="btn btn-outline btn-sm" onClick={function () {
                  if (window.confirm(t("confirmPatientRelease"))) {
                    const reason = releaseReason();
                    if (reason) run("release-consult-" + c.id, function () {
                      return api.post("/consultations/" + c.id + "/release-to-patient", { reason: reason });
                    }, "patientReleased");
                  }
                }}>{t("releaseToPatient")}</button>}
            </div>
            )}
            {show("approve-consult-" + c.id)}
            {show("release-consult-" + c.id)}
            {consultEdit && consultEdit.id === c.id && (
            <form className="rd-inline-form" onSubmit={function (e) {
              e.preventDefault();
              run("edit-consult-" + c.id, function () {
                return api.put("/consultations/" + c.id, consultEdit);
              }, "rd.updated").then(function (ok) { if (ok) setConsultEdit(null); });
            }}>
              <label className="field">{t("rd.consultNotes")}<textarea rows="2" value={consultEdit.notes} onChange={function (e) { setConsultEdit(Object.assign({}, consultEdit, { notes: e.target.value })); }} /></label>
              <label className="field">{t("ref.outcome")}<input value={consultEdit.outcome} onChange={function (e) { setConsultEdit(Object.assign({}, consultEdit, { outcome: e.target.value })); }} /></label>
              <label className="field">{t("resultEditReason")} *<textarea rows="2" value={consultEdit.reason} onChange={function (e) { setConsultEdit(Object.assign({}, consultEdit, { reason: e.target.value })); }} required /></label>
              <div className="form-actions"><button className="btn btn-primary">{t("save")}</button><button type="button" className="btn btn-ghost" onClick={function () { setConsultEdit(null); }}>{t("cancel")}</button></div>
              {show("edit-consult-" + c.id)}
            </form>
            )}
          </div>; })}
          {canClinical && (
            <form onSubmit={function (e) { e.preventDefault(); run("consult", function () { return api.post("/consultations", { patient_id: r.patient_id, notes: consultNote.notes, outcome: consultNote.outcome, is_demo_call: false }); }, "rd.consultAdded").then(function (ok) { if (ok) setConsultNote({ notes: "", outcome: "" }); }); }}>
              <label className="field">{t("rd.consultNotes")}<textarea rows="2" value={consultNote.notes} onChange={function (e) { setConsultNote(Object.assign({}, consultNote, { notes: e.target.value })); }} /></label>
              <label className="field">{t("ref.outcome")}<input value={consultNote.outcome} onChange={function (e) { setConsultNote(Object.assign({}, consultNote, { outcome: e.target.value })); }} /></label>
              {show("consult")}
              <div className="form-actions"><button className="btn btn-outline">{t("rd.addConsult")}</button></div>
            </form>
          )}
        </div>

        <div className="card">
          <h3>{t("rd.investigations")}</h3>
          {data.investigations.length === 0 && <p className="muted">{t("rd.noneRequested")}</p>}
          {data.investigations.map(function (i) { return <div key={i.id} className="note-item">
            <strong>#{i.id} {tv("inv", i.investigation_type)}</strong> <StatusBadge value={i.status} />
            {i.report_summary && <p>{i.report_summary}</p>}<p className="muted">{i.next_action}</p>
            {i.patient_release_status && <p className="muted">{t("resultStatus")}: {tv("st", i.patient_release_status)}</p>}
            {canClinical && i.status === "CLINICIAN_REVIEWED" && !i.patient_released_at && i.patient_release_status !== "APPROVED" && <button type="button" className="btn btn-outline btn-sm" onClick={function () {
              const reason = window.prompt(t("resultApprovalReason"));
              if (reason && reason.trim()) run("approve-investigation-" + i.id, function () {
                return api.post("/investigations/" + i.id + "/approve-result", { reason: reason.trim() });
              }, "resultApproved");
            }}>{t("approveResult")}</button>}
            {canClinical && i.patient_release_status === "APPROVED" && !i.patient_released_at && <button type="button" className="btn btn-outline btn-sm" onClick={function () {
              if (!window.confirm(t("confirmPatientRelease"))) return;
              const reason = releaseReason();
              if (reason) run("release-investigation-" + i.id, function () {
                return api.post("/investigations/" + i.id + "/release-to-patient", { reason: reason });
              }, "patientReleased");
            }}>{t("releaseToPatient")}</button>}
            {i.patient_released_at && <p className="muted">{t("patientReleased")}</p>}
            {show("approve-investigation-" + i.id)}
            {show("release-investigation-" + i.id)}
          </div>; })}
          {canClinical && (
            <form onSubmit={function (e) { e.preventDefault(); run("inv", function () { return api.post("/investigations", Object.assign({ patient_id: r.patient_id, referral_id: r.id }, investigation)); }, "rd.investigationRequested"); }}>
              <label className="field">{t("rd.investigationType")}<select value={investigation.investigation_type} onChange={function (e) { setInvestigation(Object.assign({}, investigation, { investigation_type: e.target.value })); }}>
                {INVESTIGATION_TYPES.map(function (v) { return <option key={v} value={v}>{tv("inv", v)}</option>; })}</select></label>
              <label className="field">{t("diag.nextAction")}<input value={investigation.next_action} onChange={function (e) { setInvestigation(Object.assign({}, investigation, { next_action: e.target.value })); }} /></label>
              {show("inv")}
              <div className="form-actions"><button className="btn btn-outline">{t("rd.requestInvestigation")}</button></div>
            </form>
          )}
          <Link className="btn btn-ghost btn-sm" to="/diagnostics">{t("rd.openDiagnostics")}</Link>
        </div>

        <div className="card">
          <h3>{t("appointments")}</h3>
          {data.appointments.length === 0 && <p className="muted">{t("appt.none")}</p>}
          {data.appointments.map(function (a) {
            return (
              <div key={a.id} className="note-item">{formatDate(a.appointment_date)} {a.appointment_time} · {a.hospital_name} · {tv("mode", a.mode)} <StatusBadge value={a.status} />
                {a.missed_reason && <p className="muted">{t("wf.appt.missedReason")}: {tv("wf.missed", a.missed_reason)}{a.missed_note ? " – " + a.missed_note : ""}</p>}
              </div>
            );
          })}
        </div>

        <div className="card">
          <h3>{t("wf.rem.title2")}</h3>
          <ReminderList reminders={reminders} />
          {canRemind && <div className="form-actions"><button className="btn btn-outline btn-sm" onClick={function () { setShowReminder(true); }}><Icon name="bell" size={14} />{t("wf.rem.send")}</button></div>}
        </div>
      </div>

      <div className="card no-print" id="outcomes">
        <h3>{t("wf.dx.title")}</h3>
        <p className="muted rd-help">{t("wf.dx.intro")}</p>
        <div className="grid-2">
          <div>
            <h4>{t("wf.dx.recorded")}</h4>
            {data.diagnoses.length === 0 && <p className="muted">{t("wf.dx.none")}</p>}
            {data.diagnoses.map(function (d) {
              return (
                <div key={d.id} className="note-item">
                  <strong>{tv("dxcat", d.category)}</strong> {d.is_simulated && <span className="badge badge-amber">{t("dxcat.simulated")}</span>}
                  {d.summary && <p>{d.summary}</p>}
                  <small className="muted">{formatDateTime(d.created_at)} · {t("wf.dx.enteredBy", { name: d.entered_by_name || "-" })}{d.entered_role ? " (" + t(d.entered_role) + ")" : ""}{d.investigation_id ? " · " + t("wf.dx.investigationRef", { id: d.investigation_id }) : ""}{d.referral_id && d.referral_id !== r.id ? " · " + t("wf.dx.otherReferral", { id: d.referral_id }) : ""}</small>
                </div>
              );
            })}
          </div>
          {canClinical && (
            <form onSubmit={addDiagnosis}>
              <h4>{t("wf.dx.add")}</h4>
              <label className="field">{t("wf.dx.category")}<select value={dx.category} onChange={function (e) { setDx(Object.assign({}, dx, { category: e.target.value, investigation_id: "" })); }}>
                {DX_CATEGORIES.map(function (c) { return <option key={c} value={c}>{tv("dxcat", c)}</option>; })}</select></label>
              <ul className="dx-help">
                {DX_CATEGORIES.map(function (c) { return <li key={c} className={dx.category === c ? "on" : ""}><strong>{tv("dxcat", c)}</strong> – {t("wf.dxhelp." + c)}</li>; })}
              </ul>
              <label className="field">{PATHOLOGY.includes(dx.category) ? t("wf.dx.investigationRequired") : t("wf.dx.investigationOptional")}
                <select value={dx.investigation_id} onChange={function (e) { setDx(Object.assign({}, dx, { investigation_id: e.target.value })); }}>
                  <option value="">--</option>
                  {dxInvestigations.map(function (i) { return <option key={i.id} value={i.id}>#{i.id} {tv("inv", i.investigation_type)} ({tv("st", i.status)})</option>; })}
                </select>
              </label>
              {PATHOLOGY.includes(dx.category) && reportInvestigations.length === 0 && <p className="alert alert-warn">{t("wf.dx.noReport")}</p>}
              <label className="field">{t("wf.dx.summary")}<textarea rows="2" value={dx.summary} onChange={function (e) { setDx(Object.assign({}, dx, { summary: e.target.value })); }} /></label>
              <p className="muted rd-help">{t("wf.dx.appendOnly")}</p>
              {show("dx")}
              <div className="form-actions"><button className="btn btn-primary">{t("wf.dx.save")}</button></div>
            </form>
          )}
        </div>

        <h3 className="rd-subhead">{t("wf.tx.title")}</h3>
        {data.treatments.length === 0 && <p className="muted">{t("wf.tx.none")}</p>}
        {data.treatments.length > 0 && (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>{t("status")}</th><th>{t("wf.tx.facility")}</th><th>{t("wf.tx.started")}</th><th>{t("wf.tx.completed")}</th><th>{t("wf.tx.nextFollowup")}</th><th>{t("notes")}</th><th>{t("wf.tx.updatedAt")}</th>{canTreat && <th>{t("update")}</th>}</tr></thead>
              <tbody>
                {data.treatments.map(function (x) {
                  const ed = editOf(x);
                  return (
                    <tr key={x.id}>
                      <td><StatusBadge value={x.status} label={tv("tx", x.status)} /></td><td>{x.facility || "-"}</td><td>{formatDate(x.started_on)}</td><td>{formatDate(x.completed_on)}</td>
                      <td>{formatDate(x.next_followup_date)}</td><td>{x.notes || "-"}</td><td>{formatDateTime(x.updated_at)}</td>
                      {canTreat && (
                        <td>
                          <div className="tx-edit">
                            <select aria-label={t("status")} value={ed.status} onChange={function (e) { setEdit(x, "status", e.target.value); }}>{TX_STATUSES.map(function (s) { return <option key={s} value={s}>{tv("tx", s)}</option>; })}</select>
                            <input type="date" aria-label={t("wf.tx.nextFollowup")} value={ed.next_followup_date} onChange={function (e) { setEdit(x, "next_followup_date", e.target.value); }} />
                            <button type="button" className="btn btn-outline btn-sm" onClick={function () { updateTreatment(x); }}>{t("save")}</button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {canTreat && (
          <form className="form-grid rd-tx-form" onSubmit={addTreatment}>
            <h4 className="span-2">{t("wf.tx.add")}</h4>
            <label>{t("wf.tx.diagnosis")}<select value={tx.diagnosis_id} onChange={function (e) { setTx(Object.assign({}, tx, { diagnosis_id: e.target.value })); }}>
              <option value="">--</option>{data.diagnoses.map(function (d) { return <option key={d.id} value={d.id}>{tv("dxcat", d.category)} · {formatDate(d.created_at)}</option>; })}</select></label>
            <label>{t("status")}<select value={tx.status} onChange={function (e) { setTx(Object.assign({}, tx, { status: e.target.value })); }}>{TX_STATUSES.map(function (s) { return <option key={s} value={s}>{tv("tx", s)}</option>; })}</select></label>
            <label className="span-2">{t("wf.tx.facility")}<input value={tx.facility} onChange={function (e) { setTx(Object.assign({}, tx, { facility: e.target.value })); }} /></label>
            <label>{t("wf.tx.started")}<input type="date" value={tx.started_on} onChange={function (e) { setTx(Object.assign({}, tx, { started_on: e.target.value })); }} /></label>
            <label>{t("wf.tx.completed")}<input type="date" value={tx.completed_on} onChange={function (e) { setTx(Object.assign({}, tx, { completed_on: e.target.value })); }} /></label>
            <label>{t("wf.tx.nextFollowup")}<input type="date" value={tx.next_followup_date} onChange={function (e) { setTx(Object.assign({}, tx, { next_followup_date: e.target.value })); }} /></label>
            <label>{t("notes")}<input value={tx.notes} onChange={function (e) { setTx(Object.assign({}, tx, { notes: e.target.value })); }} /></label>
            <p className="muted rd-help span-2">{t("wf.tx.followupHelp")}</p>
            <div className="span-2">{show("tx")}</div>
            <div className="form-actions span-2"><button className="btn btn-primary">{t("wf.tx.save")}</button></div>
          </form>
        )}
        {!canTreat && show("tx")}
      </div>

      {role === "SPECIALIST" && r.screening_id && (
        <section className="card image-replacement-section">
          <div className="image-replacement-heading">
            <div><h3>{t("imgReplace.specialistTitle")}</h3><p className="muted">{t("imgReplace.specialistHelp")}</p></div>
            <button type="button" className="btn btn-primary" disabled={!imageReplacementData.images.length}
              onClick={function () { openImageRequest(null); }}>
              <Icon name="camera" size={16} />{t("imgReplace.requestNewImage")}
            </button>
          </div>
          {imageReplacementError && <p className="error-text" role="alert">{errorMessage(imageReplacementError, t)}</p>}
          {show("image-replacement")}
          {imageReplacementData.requests.length === 0 && <p className="muted">{t("imgReplace.noRequests")}</p>}
          {imageReplacementData.requests.map(function (request) {
            return (
              <article className="image-replacement-request" key={request.id}>
                <div className="image-replacement-heading">
                  <div><strong>{t("imgReplace.status." + request.status)}</strong>
                    <p className="muted">{t("imgReplace.requestDate")}: {formatDateTime(request.created_at)}</p></div>
                </div>
                <p><strong>{t("imgReplace.reasonLabel")}:</strong> {request.reason === "OTHER" ? request.other_reason : t("imgReplace.reason." + request.reason)}</p>
                <p><strong>{t("imgReplace.instructions")}:</strong> {request.patient_instructions}</p>
                <div className="image-replacement-thumbnails">
                  <div><small>{t("imgReplace.previousImage")}</small><SecureImage resource={"image:" + request.original_image_id} alt={t("imgReplace.previousImage")} /></div>
                  {request.replacement_image_id && <div><small>{t("imgReplace.latestReplacement")}</small>
                    <SecureImage resource={"image:" + request.replacement_image_id} alt={t("imgReplace.latestReplacement")} /></div>}
                </div>
                {request.status === "REPLACEMENT_SUBMITTED" && (
                  <div className="row-actions">
                    <button type="button" className="btn btn-primary btn-sm" onClick={function () { acceptImageReplacement(request); }}>
                      <Icon name="check" size={15} />{t("imgReplace.acceptReplacement")}
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={function () { openImageRequest(request); }}>
                      {t("imgReplace.requestAnother")}
                    </button>
                  </div>
                )}
                <ol className="image-replacement-history">
                  {(request.history || []).map(function (event, index) {
                    return <li key={index}><strong>{t("imgReplace.status." + event.status)}</strong><time>{formatDateTime(event.created_at)}</time></li>;
                  })}
                </ol>
              </article>
            );
          })}
        </section>
      )}

      {imageRequestModal && (
        <Modal title={t(imageRequestModal.mode === "new" ? "imgReplace.requestTitle" : "imgReplace.requestAnotherTitle")} wide
          onClose={function () { setImageRequestModal(null); }}>
          <form onSubmit={saveImageRequest}>
            {imageRequestModal.mode === "new" && (
              <label className="field">{t("imgReplace.selectOriginal")} *
                <select required value={imageRequestForm.original_image_id} onChange={function (event) {
                  setImageRequestForm(Object.assign({}, imageRequestForm, { original_image_id: event.target.value }));
                }}>
                  {imageReplacementData.images.map(function (image) {
                    return <option key={image.id} value={image.id}>{t(image.oral_view)} · #{image.id} · {formatDateTime(image.created_at)}</option>;
                  })}
                </select>
              </label>
            )}
            <label className="field">{t("imgReplace.reasonLabel")} *
              <select value={imageRequestForm.reason} onChange={function (event) {
                setImageRequestForm(Object.assign({}, imageRequestForm, { reason: event.target.value }));
              }}>
                {["BLURRED", "POOR_LIGHTING", "INCORRECT_ANGLE", "ORAL_REGION_NOT_VISIBLE", "WRONG_IMAGE", "INCOMPLETE_IMAGE", "OTHER"].map(function (reason) {
                  return <option key={reason} value={reason}>{t("imgReplace.reason." + reason)}</option>;
                })}
              </select>
            </label>
            {imageRequestForm.reason === "OTHER" && <label className="field">{t("imgReplace.otherReason")} *
              <input required maxLength={300} value={imageRequestForm.other_reason} onChange={function (event) {
                setImageRequestForm(Object.assign({}, imageRequestForm, { other_reason: event.target.value }));
              }} />
            </label>}
            <label className="field">{t("imgReplace.instructions")} *
              <textarea required maxLength={1000} rows={4} value={imageRequestForm.patient_instructions} onChange={function (event) {
                setImageRequestForm(Object.assign({}, imageRequestForm, { patient_instructions: event.target.value }));
              }} />
            </label>
            <p className="muted">{t("imgReplace.patientFacingOnly")}</p>
            {imageReplacementError && <p className="error-text" role="alert">{errorMessage(imageReplacementError, t)}</p>}
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={function () { setImageRequestModal(null); }}>{t("cancel")}</button>
              <button className="btn btn-primary"><Icon name="send" size={16} />{t("imgReplace.saveRequest")}</button>
            </div>
          </form>
        </Modal>
      )}

      {showAppt && (
        <Modal title={t("rd.requestApptTitle")} wide onClose={function () { setShowAppt(false); }}>
          <AppointmentForm patientId={r.patient_id} referralId={r.id} hospital={r.hospital_name} specialistId={r.specialist_id}
            onCancel={function () { setShowAppt(false); }} onSaved={function () { setShowAppt(false); setFeedback({ where: "track", key: "rd.apptRequested" }); load(); }} />
        </Modal>
      )}
      {showReminder && (
        <ReminderModal patientId={r.patient_id} referralId={r.id} appointments={openAppointments} name={r.full_name}
          onClose={function () { setShowReminder(false); }} onSent={function () { load(); }} />
      )}
      {escalating && (
        <Modal title={t("wf.rd.escalateTitle", { id: r.id })} onClose={function () { setEscalating(false); }}>
          <form onSubmit={escalate}>
            <p className="muted">{t("wf.rd.escalateHelp")}</p>
            <label className="field">{t("wf.escalationNote")} *<textarea rows="4" maxLength={1000} value={escalateNote} onChange={function (e) { setEscalateNote(e.target.value); }} /></label>
            {escalateError && <p className="error-text" role="alert">{typeof escalateError === "string" ? t(escalateError) : errorMessage(escalateError, t)}</p>}
            <div className="form-actions"><button type="button" className="btn btn-ghost" onClick={function () { setEscalating(false); }}>{t("cancel")}</button><button className="btn btn-danger">{t("wf.escalate")}</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}
export default ReferralDetailPage;
