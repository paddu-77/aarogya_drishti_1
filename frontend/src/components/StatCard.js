import { Link } from "react-router-dom";
import Icon from "./Icon";
import "./StatCard.css";
// Small dashboard number card. If "to" is given the card is clickable. icon is an Icon name.
function StatCard(props) {
  const body = (
    <>
      <div className={"stat-icon tone-" + (props.tone || "teal")}><Icon name={props.icon} size={22} /></div>
      <div><div className="stat-value">{props.value === undefined ? "–" : props.value}</div><div className="stat-label">{props.label}</div></div>
    </>
  );
  if (props.to) return <Link to={props.to} className="stat-card">{body}</Link>;
  return <div className="stat-card">{body}</div>;
}
export default StatCard;
