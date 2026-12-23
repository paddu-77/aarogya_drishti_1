import { useEffect, useState } from "react";
import { signedUrl } from "../services/files";
import { useLang } from "../translations/LanguageContext";

// <img> for a private file, loaded through a short-lived signed URL (resource = "image:<id>")
function SecureImage(props) {
  const { t } = useLang();
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(function () {
    let alive = true;
    setSrc(null); setFailed(false);
    signedUrl(props.resource).then(function (u) { if (alive) setSrc(u); }).catch(function () { if (alive) setFailed(true); });
    return function () { alive = false; };
  }, [props.resource]);
  if (failed) return <span className={"secure-image-missing " + (props.className || "")}>{t("files.unavailable")}</span>;
  if (!src) return <span className={"secure-image-loading " + (props.className || "")} aria-busy="true"></span>;
  return <img className={props.className} src={src} alt={props.alt || ""} loading="lazy" />;
}
export default SecureImage;
