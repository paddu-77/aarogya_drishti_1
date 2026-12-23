import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import ChartCard from "../components/ChartCard";
import StatCard from "../components/StatCard";
import Icon from "../components/Icon";
import { formatMonth } from "../services/labels";

function ReportsPage() {
  const { user } = useAuth();
  const { t } = useLang();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const monthlyData = useMemo(function () {
    return data ? data.monthly.map(function (row) { return Object.assign({}, row, { name: formatMonth(row.month_key) }); }) : [];
  }, [data]);

  useEffect(function () {
    api.get("/dashboard/summary").then(function (r) { setData(r.data); }).catch(setError);
  }, []);

  if (error) return <p className="error-text">{errorMessage(error, t)}</p>;
  if (!data) return <div className="loading-state"><span className="spinner spinner-dark"></span>{t("loading")}</div>;
  const c = data.counts;
  const admin = user.role === "DISTRICT_ADMIN";

  return (
    <div>
      <div className="page-head">
        <div><h1>{t("rpt.title")}</h1><p>{t("rpt.lead")}</p></div>
        {admin && <Link className="btn btn-primary" to="/district"><Icon name="barChart" size={16} />{t("rpt.openDistrict")}</Link>}
      </div>
      <div className="grid-stats">
        <StatCard icon="users" label={t("totalPatients")} value={c.total_patients} />
        <StatCard icon="clipboard" label={t("totalScreenings")} value={c.total_screenings} />
        <StatCard icon="referral" label={t("specialistReferrals")} value={c.referrals} />
        <StatCard icon="calendar" label={t("upcomingAppointments")} value={c.upcoming_appointments} />
      </div>
      <div className="grid-2">
        <ChartCard title={t("monthlyChart")} data={monthlyData} type="line" />
        <ChartCard title={t("statusChart")} data={data.by_status} type="pie" translate="st" />
      </div>
      <div className="grid-2">
        <ChartCard title={t("villageChart")} data={data.by_village} type="bar" />
        <ChartCard title={t("referralChart")} data={data.referral_stats} type="pie" translate="st" />
      </div>
    </div>
  );
}
export default ReportsPage;
