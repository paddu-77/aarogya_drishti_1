import { useEffect, useMemo, useState } from "react";
import api, { errorMessage } from "../services/api";
import { useLang } from "../translations/LanguageContext";
import StatCard from "../components/StatCard";
import ChartCard from "../components/ChartCard";
import Icon from "../components/Icon";
import { formatDateTime, formatMonth } from "../services/labels";
import "./DistrictPage.css";

const FILTERS = [
  { key: "village", option: "villages", all: "ins.dAllVillages", label: "village" },
  { key: "phc", option: "phcs", all: "ins.dAllPhcs", label: "phc" },
  { key: "mandal", option: "mandals", all: "ins.dAllMandals", label: "mandal" },
];
const BREAKDOWNS = [
  { key: "village", rows: "by_village", tab: "dist.byVillage", col: "village" },
  { key: "phc", rows: "by_phc", tab: "dist.byPhc", col: "phc" },
  { key: "mandal", rows: "by_mandal", tab: "ins.dByMandal", col: "mandal" },
];
const STATUS_FILTERS = [
  { key: "screening_status", option: "screening_statuses", label: "co.screeningStatus" },
  { key: "referral_status", option: "referral_statuses", label: "co.referralStatus" },
];
const EMPTY_FILTERS = { village: "", phc: "", mandal: "", screening_status: "", referral_status: "", date_from: "", date_to: "" };

function activeFilters(filters) {
  const params = {};
  Object.keys(filters).forEach(function (k) { if (filters[k]) params[k] = filters[k]; });
  return params;
}

// Blob requests return error bodies as a Blob; parse them so errorMessage() can translate the code
async function readBlobError(err) {
  const res = err && err.response;
  if (res && typeof Blob !== "undefined" && res.data instanceof Blob) {
    try { res.data = JSON.parse(await res.data.text()); } catch (e) { res.data = null; }
  }
  return err;
}

function fileNameFrom(disposition, fallback) {
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(disposition || "");
  if (star) { try { return decodeURIComponent(star[1].trim().replace(/"/g, "")); } catch (e) { /* use the plain filename */ } }
  const plain = /filename="?([^";]+)"?/i.exec(disposition || "");
  return plain ? plain[1].trim() : fallback;
}

// District Administrator dashboard: aggregate, de-identified numbers only (GET /dashboard/district)
function DistrictPage() {
  const { t, tv } = useLang();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("village");
  const [exporting, setExporting] = useState(null);
  const [exportError, setExportError] = useState(null);
  const monthlyData = useMemo(function () {
    return data ? data.monthly.map(function (row) { return Object.assign({}, row, { name: formatMonth(row.month_key) }); }) : [];
  }, [data]);

  useEffect(function () {
    let alive = true;
    setLoading(true);
    api.get("/dashboard/district", { params: activeFilters(filters) })
      .then(function (r) { if (alive) { setData(r.data); setError(null); } })
      .catch(function (e) { if (alive) setError(e); })
      .finally(function () { if (alive) setLoading(false); });
    return function () { alive = false; };
  }, [filters]);

  function setFilter(key, value) {
    setFilters(Object.assign({}, filters, { [key]: value }));
  }

  async function download(format) {
    setExporting(format); setExportError(null);
    try {
      const res = await api.get("/dashboard/district/export", { responseType: "blob", params: Object.assign({ format: format }, activeFilters(filters)) });
      const name = fileNameFrom(res.headers["content-disposition"], "aarogya-drishti-district-report." + format);
      const url = URL.createObjectURL(res.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    } catch (err) {
      setExportError(await readBlobError(err));
    }
    setExporting(null);
  }

  if (error && !data) return <div className="card error-text">{errorMessage(error, t)}</div>;
  if (!data) return <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>;

  const c = data.counts, r = data.rates;
  const options = data.options || {};
  function na(v) { return v === null || v === undefined ? t("ins.na") : v; }
  function pct(v) { return v === null || v === undefined ? t("ins.na") : v + "%"; }
  const threshold = data.small_cell_threshold;
  const dxPlotted = (data.diagnoses || []).filter(function (d) { return typeof d.value === "number"; });
  const dxHidden = dxPlotted.length < (data.diagnoses || []).length;
  const breakdown = BREAKDOWNS.find(function (b) { return b.key === tab; });
  const rows = data[breakdown.rows] || [];

  return (
    <div className="district-page">
      <div className="page-head district-band">
        <div><h1>{t("district")}</h1><p>{t("dist.subtitle")} · {t("ins.dGenerated", { time: formatDateTime(data.generated_at) })}</p></div>
        <div className="row-actions">
          <button className="btn btn-outline" onClick={function () { window.print(); }}><Icon name="printer" size={16} />{t("print")}</button>
          <button className="btn btn-outline" disabled={!!exporting} onClick={function () { download("xlsx"); }}>
            <Icon name="download" size={16} />{exporting === "xlsx" ? t("ins.dPreparing") : t("ins.dExcel")}</button>
          <button className="btn btn-primary" disabled={!!exporting} onClick={function () { download("pdf"); }}>
            <Icon name="fileText" size={16} />{exporting === "pdf" ? t("ins.dPreparing") : t("ins.dPdf")}</button>
        </div>
      </div>
      {exportError && <div className="alert alert-error no-print" role="alert"><Icon name="alert" size={18} /><p>{errorMessage(exportError, t)}</p></div>}

      <div className="card district-filters">
        <h3>{t("ins.dFilters")}</h3>
        <div className="toolbar">
          {FILTERS.map(function (f) {
            const values = (options[f.option] || []).slice().sort();
            return (
              <label key={f.key} className="district-filter">{t(f.label)}
                <select value={filters[f.key]} onChange={function (e) { setFilter(f.key, e.target.value); }}>
                  <option value="">{t(f.all)}</option>
                  {values.map(function (v) { return <option key={v} value={v}>{v}</option>; })}
                </select>
              </label>
            );
          })}
          {STATUS_FILTERS.map(function (f) {
            return (
              <label key={f.key} className="district-filter">{t(f.label)}
                <select value={filters[f.key]} onChange={function (e) { setFilter(f.key, e.target.value); }}>
                  <option value="">{t("co.allStatuses")}</option>
                  {(data[f.option] || []).map(function (v) { return <option key={v} value={v}>{tv("st", v)}</option>; })}
                </select>
              </label>
            );
          })}
          <label className="district-filter">{t("co.dateFrom")}
            <input type="date" value={filters.date_from} max={filters.date_to || undefined} onChange={function (e) { setFilter("date_from", e.target.value); }} /></label>
          <label className="district-filter">{t("co.dateTo")}
            <input type="date" value={filters.date_to} min={filters.date_from || undefined} onChange={function (e) { setFilter("date_to", e.target.value); }} /></label>
          <button className="btn btn-ghost no-print" disabled={!Object.keys(activeFilters(filters)).length} onClick={function () { setFilters(EMPTY_FILTERS); }}>
            <Icon name="x" size={16} />{t("ins.dClear")}</button>
          {loading && <span className="district-updating muted" role="status"><span className="spinner spinner-dark"></span>{t("ins.dUpdating")}</span>}
        </div>
        {error && <p className="error-text" role="alert">{errorMessage(error, t)}</p>}
        <p className="muted district-export-note">{t("co.dateHelp")} {t("ins.dExportNote")}</p>
      </div>

      <div className="grid-stats">
        <StatCard icon="clipboard" label={t("totalScreenings")} value={c.total_screenings} />
        <StatCard icon="users" tone="blue" label={t("ins.dScreeningRate")} value={pct(r.screening_rate)} />
        <StatCard icon="users" tone="blue" label={t("totalPatients")} value={c.registered_patients} />
        <StatCard icon="clock" tone="amber" label={t("co.pendingReview")} value={c.pending_review} />
        <StatCard icon="clipboardCheck" tone="blue" label={t("ins.dReviews", { rate: pct(r.review_rate) })} value={c.mo_reviewed} />
        <StatCard icon="target" tone="amber" label={t("ins.dAiSuspicious")} value={c.ai_suspicious} />
        <StatCard icon="camera" tone="amber" label={t("ins.dAiInsufficient")} value={c.ai_insufficient} />
        <StatCard icon="stethoscope" tone="red" label={t("ins.dClinSuspicious")} value={c.clinically_suspicious} />
        <StatCard icon="referral" label={t("ins.dReferrals", { rate: pct(r.referral_completion_rate) })} value={c.referrals} />
        <StatCard icon="clock" tone="red" label={t("ins.dOverdue")} value={c.referrals_overdue} />
        <StatCard icon="calendar" tone="green" label={t("dist.completedAppts")} value={c.appointments_completed} />
        <StatCard icon="x" tone="red" label={t("ins.dMissed", { rate: pct(r.missed_appointment_rate) })} value={c.appointments_missed} />
        <StatCard icon="flask" tone="amber" label={t("ins.dBiopsies")} value={c.biopsies_pending} />
        <StatCard icon="fileText" tone="green" label={t("co.completedInvestigations")} value={c.pathology_completed} />
        <StatCard icon="stethoscope" tone="green" label={t("co.clinicianConfirmed")} value={c.clinician_confirmed_outcomes} />
        <StatCard icon="activity" tone="blue" label={t("ins.dTreatment", { rate: pct(r.treatment_linkage_rate) })} value={c.treatment_linked} />
        <StatCard icon="calendar" tone="red" label={t("co.followupOverdue")} value={c.followup_overdue} />
        <StatCard icon="phone" tone="red" label={t("ins.dLost")} value={c.lost_to_follow_up} />
        <StatCard icon="clock" tone="blue" label={t("ins.dAvgReview")} value={na(c.avg_hours_to_review)} />
        <StatCard icon="calendar" tone="blue" label={t("ins.dAvgDiagnosis")} value={na(c.avg_days_to_diagnosis)} />
      </div>

      <div className="grid-2 district-charts">
        <ChartCard type="line" title={t("monthlyChart")} data={monthlyData} />
        <div>
          <ChartCard type="pie" title={t("ins.dDxChart")} data={dxPlotted} translate="dxcat" />
          {dxHidden && <p className="muted district-note">{t("ins.dDxHidden", { n: threshold })}</p>}
        </div>
      </div>

      <div className="card">
        <h3>{t("ins.dBreakdown")}</h3>
        <div className="tabs" role="group" aria-label={t("ins.dBreakdown")}>
          {BREAKDOWNS.map(function (b) {
            return <button key={b.key} className={tab === b.key ? "on" : ""} aria-pressed={tab === b.key} onClick={function () { setTab(b.key); }}>{t(b.tab)}</button>;
          })}
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t(breakdown.col)}</th><th>{t("dist.screenings")}</th><th>{t("referrals")}</th><th>{t("ins.dAiSuspiciousCol")}</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan="4" className="empty">{t("noData")}</td></tr>}
              {rows.map(function (v) {
                return <tr key={v.name}><td>{v.name}</td><td>{v.screenings}</td><td>{v.referrals}</td><td>{v.ai_suspicious}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
        <p className="muted district-note">{t("ins.dSuppressNote", { n: threshold })}</p>
        <p className="muted district-note">{t("dist.privacyNote")}</p>
      </div>
    </div>
  );
}
export default DistrictPage;
