import { useEffect, useState } from "react";
import { useLang } from "../translations/LanguageContext";
import { canInstall, isInstalled, onInstallChange, promptInstall, applyUpdate, hasWaitingUpdate, onUpdateChange } from "../services/registerSW";
import Icon from "./Icon";

function PwaManager() {
  const { t } = useLang();
  const [installable, setInstallable] = useState(canInstall());
  const { waiting } = hasWaitingUpdate();
  const [updateReady, setUpdateReady] = useState(waiting);
  const [dismissed, setDismissed] = useState(sessionStorage.getItem("ad_pwa_install_hide") === "1");

  useEffect(function () {
    const offInstall = onInstallChange(function () { setInstallable(canInstall()); });
    const offUpdate = onUpdateChange(function () { setUpdateReady(hasWaitingUpdate().waiting); });
    return function () { offInstall(); offUpdate(); };
  }, []);

  if (updateReady) {
    return (
      <div className="pwa-banner" role="status">
        <Icon name="refresh" size={18} />
        <span>{t("pwa.updateReady")}</span>
        <button type="button" className="btn btn-primary btn-sm" onClick={applyUpdate}>{t("pwa.reload")}</button>
      </div>
    );
  }
  if (!installable || dismissed || isInstalled()) return null;
  return (
    <div className="pwa-banner" role="status">
      <Icon name="smartphone" size={18} />
      <span>{t("pwa.installHint")}</span>
      <button type="button" className="btn btn-primary btn-sm" onClick={function () { promptInstall(); }}>{t("pwa.install")}</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={function () { sessionStorage.setItem("ad_pwa_install_hide", "1"); setDismissed(true); }}>{t("ins.dashDismiss")}</button>
    </div>
  );
}
export default PwaManager;
