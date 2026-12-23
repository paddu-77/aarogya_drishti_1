import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import api, { errorMessage } from "../../services/api";
import { useLang } from "../../translations/LanguageContext";
import useFetch from "../../services/useFetch";
import { formatDate } from "../../services/labels";
import Icon from "../../components/Icon";
import StatusBadge from "../../components/StatusBadge";
import EmptyState from "../../components/EmptyState";
import Modal from "../../components/Modal";
import VideoCall from "../../components/VideoCall";
import { PageHead, PageState, ACTIVE_APPOINTMENT, dateOnly, todayIso } from "./portalHelpers";

const VIDEO_JOINABLE = ["CONFIRMED", "RESCHEDULED"];

function AppointmentCard(props) {
  const { t, tv } = useLang();
  const a = props.appt;
  const canJoin = props.onJoin && a.mode === "VIDEO" && VIDEO_JOINABLE.includes(a.status);
  return (
    <div className="pp-item">
      <span className="pp-item-icon"><Icon name={a.mode === "VIDEO" ? "video" : "mapPin"} size={20} /></span>
      <div className="pp-item-body">
        <p className="pp-item-title">{formatDate(a.appointment_date)} · {a.appointment_time} <StatusBadge value={a.status} /></p>
        <p className="pp-item-meta">
          <span><Icon name="mapPin" size={14} />{a.hospital_name}</span>
          <span><Icon name={a.mode === "VIDEO" ? "video" : "user"} size={14} />{tv("mode", a.mode)}</span>
          {a.specialist_name && <span><Icon name="stethoscope" size={14} />{a.specialist_name}</span>}
        </p>
      </div>
      {(props.onCancel || canJoin) && (
        <div className="pp-item-actions">
          {canJoin && <button className="btn btn-primary btn-sm" onClick={function () { props.onJoin(a); }}><Icon name="video" size={16} />{t("wf.pp.joinVideo")}</button>}
          {props.onCancel && <button className="btn btn-danger btn-sm" onClick={function () { props.onCancel(a); }} disabled={props.busy}>{t("appt.cancel")}</button>}
        </div>
      )}
    </div>
  );
}

// My Appointments: upcoming (cancellable) and past appointments
function MyAppointmentsPage() {
  const { t } = useLang();
  const location = useLocation();
  const list = useFetch("/patient-portal/appointments");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(location.state && location.state.booked ? "book.success" : "");
  const [error, setError] = useState(null);
  const [calling, setCalling] = useState(null);

  async function cancel(a) {
    if (!window.confirm(t("appt.cancelConfirm", { date: formatDate(a.appointment_date), time: a.appointment_time }))) return;
    setBusy(true); setError(null); setMessage("");
    try { await api.put("/patient-portal/appointments/" + a.id + "/cancel"); setMessage("appt.cancelled"); await list.reload(); }
    catch (err) { setError(err); }
    setBusy(false);
  }

  const today = todayIso();
  const rows = list.data || [];
  const upcoming = rows.filter(function (a) { return ACTIVE_APPOINTMENT.includes(a.status) && dateOnly(a.appointment_date) >= today; })
    .sort(function (x, y) { return (dateOnly(x.appointment_date) + x.appointment_time).localeCompare(dateOnly(y.appointment_date) + y.appointment_time); });
  const past = rows.filter(function (a) { return upcoming.indexOf(a) === -1; });

  return (
    <div>
      <PageHead title={t("pnav.appointments")} subtitle={t("appt.subtitle")}>
        <Link className="btn btn-primary" to="/patient/book"><Icon name="calendarPlus" size={18} />{t("pnav.book")}</Link>
      </PageHead>
      {message && <div className="alert alert-success" role="status"><Icon name="checkCircle" size={18} /><p>{t(message)}</p></div>}
      {error && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><p>{errorMessage(error, t)}</p></div>}
      <PageState loading={list.loading} error={list.error} onRetry={list.reload}>
        {rows.length === 0 ? (
          <div className="card"><EmptyState icon="calendar" title={t("appt.none")} text={t("appt.noneText")} actionTo="/patient/book" actionLabel={t("pnav.book")} actionIcon="calendarPlus" /></div>
        ) : (
          <>
            <section className="card">
              <h2 className="pp-section-title"><Icon name="calendar" size={18} />{t("appt.upcoming")}</h2>
              {upcoming.length === 0 ? <p className="muted">{t("appt.noUpcoming")}</p> : (
                <div className="pp-list">{upcoming.map(function (a) { return <AppointmentCard key={a.id} appt={a} onCancel={cancel} onJoin={setCalling} busy={busy} />; })}</div>
              )}
            </section>
            {past.length > 0 && (
              <section className="card">
                <h2 className="pp-section-title"><Icon name="clock" size={18} />{t("appt.past")}</h2>
                <div className="pp-list">{past.map(function (a) { return <AppointmentCard key={a.id} appt={a} />; })}</div>
              </section>
            )}
          </>
        )}
      </PageState>
      {calling && (
        <Modal title={t("wf.pp.videoTitle", { date: formatDate(calling.appointment_date), time: calling.appointment_time })} wide onClose={function () { setCalling(null); }}>
          <p className="muted pp-video-help">{t("wf.pp.videoHelp")}</p>
          <VideoCall appointmentId={calling.id} onLeave={function () { setCalling(null); }} />
        </Modal>
      )}
    </div>
  );
}
export default MyAppointmentsPage;
