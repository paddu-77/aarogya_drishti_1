import { memo, useMemo } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, LineChart, Line, PieChart, Pie, Cell, Legend } from "recharts";
import { useLang } from "../translations/LanguageContext";
import "./ChartCard.css";

const COLORS = ["#147E9A", "#25A9B5", "#1B5265", "#43B9C1", "#5C7882", "#0F637A", "#15957D"];

// type: "bar" | "line" | "pie". data: [{name, value}].
// translate: prefix for coded names (e.g. "st" for statuses); place names are shown as stored.
function ChartCard(props) {
  const { t, tv } = useLang();
  const data = useMemo(function () {
    return (props.data || []).map(function (d) { return props.translate ? { name: tv(props.translate, d.name), value: d.value } : d; });
  }, [props.data, props.translate, tv]);
  const valueName = t("chart.count");
  let chart;
  if (props.type === "pie") {
    chart = (<PieChart><Pie data={data} dataKey="value" nameKey="name" name={valueName} innerRadius={55} outerRadius={90} paddingAngle={2}>
      {data.map(function (d, i) { return <Cell key={i} fill={COLORS[i % COLORS.length]} />; })}</Pie><Tooltip /><Legend /></PieChart>);
  } else if (props.type === "line") {
    chart = (<LineChart data={data}><CartesianGrid strokeDasharray="3 3" stroke="var(--line)" /><XAxis dataKey="name" fontSize={12} /><YAxis allowDecimals={false} fontSize={12} /><Tooltip />
      <Line type="monotone" dataKey="value" name={valueName} stroke="#147E9A" strokeWidth={3} dot={{ r: 4, fill: "#25A9B5", stroke: "#F4FBFC", strokeWidth: 2 }} /></LineChart>);
  } else {
    chart = (<BarChart data={data}><CartesianGrid strokeDasharray="3 3" stroke="var(--line)" /><XAxis dataKey="name" fontSize={12} /><YAxis allowDecimals={false} fontSize={12} /><Tooltip />
      <Bar dataKey="value" name={valueName} fill="#1689A1" radius={[8, 8, 0, 0]} /></BarChart>);
  }
  return (
    <div className="chart-card">
      <h3>{props.title}</h3>
      {data.length === 0 ? <p className="muted">{t("chart.noData")}</p> : <div className="chart-box"><ResponsiveContainer width="100%" height="100%">{chart}</ResponsiveContainer></div>}
    </div>
  );
}
export default memo(ChartCard);
