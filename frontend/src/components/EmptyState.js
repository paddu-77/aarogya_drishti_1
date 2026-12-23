import { Link } from "react-router-dom";
import Icon from "./Icon";
import "./EmptyState.css";

// Friendly "nothing here yet" block with an optional next action
function EmptyState(props) {
  return (
    <div className="empty-state">
      <span className="empty-state-icon"><Icon name={props.icon || "info"} size={26} /></span>
      <h3>{props.title}</h3>
      {props.text && <p>{props.text}</p>}
      {props.actionTo && <Link className="btn btn-primary" to={props.actionTo}>{props.actionIcon && <Icon name={props.actionIcon} size={18} />}{props.actionLabel}</Link>}
    </div>
  );
}
export default EmptyState;
