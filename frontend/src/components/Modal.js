import { useEffect } from "react";
import { useLang } from "../translations/LanguageContext";
import Icon from "./Icon";
import "./Modal.css";
function Modal(props) {
  const { t } = useLang();
  // Escape closes the dialog
  useEffect(function () {
    function onKey(e) { if (e.key === "Escape") props.onClose(); }
    document.addEventListener("keydown", onKey);
    return function () { document.removeEventListener("keydown", onKey); };
  }, [props.onClose]);
  return (
    <div className="modal-backdrop" onClick={props.onClose}>
      <div className={"modal" + (props.wide ? " modal-wide" : "")} role="dialog" aria-modal="true" aria-label={props.title} onClick={function (e) { e.stopPropagation(); }}>
        <div className="modal-head"><h3>{props.title}</h3><button className="modal-x" onClick={props.onClose} aria-label={t("close")}><Icon name="x" size={20} /></button></div>
        <div className="modal-body">{props.children}</div>
      </div>
    </div>
  );
}
export default Modal;
