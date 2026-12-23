import { createContext, useCallback, useContext, useState } from "react";
import Icon from "../components/Icon";

const ToastContext = createContext(null);

export function ToastProvider(props) {
  const [toasts, setToasts] = useState([]);

  const dismiss = useCallback(function (id) {
    setToasts(function (list) { return list.filter(function (item) { return item.id !== id; }); });
  }, []);

  const push = useCallback(function (message, tone) {
    const id = Date.now() + Math.random();
    setToasts(function (list) { return list.concat([{ id: id, message: message, tone: tone || "info" }]).slice(-5); });
    window.setTimeout(function () { dismiss(id); }, 5000);
  }, [dismiss]);

  return (
    <ToastContext.Provider value={{ push: push }}>
      {props.children}
      <div className="toast-host" aria-live="polite">
        {toasts.map(function (item) {
          return (
            <div key={item.id} className={"toast toast-" + item.tone} role="status">
              <Icon name={item.tone === "error" ? "alert" : item.tone === "success" ? "checkCircle" : "info"} size={16} />
              <span>{item.message}</span>
              <button type="button" onClick={function () { dismiss(item.id); }} aria-label="Close"><Icon name="x" size={14} /></button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() { return useContext(ToastContext); }
