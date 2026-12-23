import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import api, { errorMessage } from "../../services/api";
import { useLang } from "../../translations/LanguageContext";
import { formatDateTime } from "../../services/labels";
import { checkQuality } from "../../services/imageQuality";
import SecureImage from "../../components/SecureImage";
import Modal from "../../components/Modal";
import Icon from "../../components/Icon";
import { PageHead, PageState } from "./portalHelpers";

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MIN_SIDE = 480;

function ImageReplacementPage() {
  const { requestId } = useParams();
  const { t } = useLang();
  const [request, setRequest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [uploadError, setUploadError] = useState(null);
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [warning, setWarning] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const inputRef = useRef(null);

  function load() {
    setLoading(true);
    api.get("/patient-portal/image-replacements/" + requestId)
      .then(function (response) { setRequest(response.data); setError(null); })
      .catch(setError)
      .finally(function () { setLoading(false); });
  }
  useEffect(function () { load(); }, [requestId]);
  useEffect(function () {
    return function () {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (warning) URL.revokeObjectURL(warning.url);
    };
  }, [previewUrl, warning]);

  async function selectFile(event) {
    const selected = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!selected) return;
    setFeedback(null); setUploadError(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl("");
    setFile(null);
    if (!["image/jpeg", "image/png"].includes(selected.type) || selected.size > MAX_FILE_SIZE) {
      setUploadError("imgReplace.invalidFile");
      return;
    }
    try {
      const quality = await checkQuality(selected, MIN_SIDE);
      if (quality.reject || quality.flags.length) {
        setWarning({ url: URL.createObjectURL(selected), quality: quality });
        return;
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(selected));
      setFile(selected);
      setUploadError(null);
    } catch (validationError) {
      setUploadError(validationError);
    }
  }

  async function submit() {
    if (!file) return;
    setBusy(true); setFeedback(null); setUploadError(null);
    const body = new FormData();
    body.append("image", file, file.name);
    try {
      await api.post("/patient-portal/image-replacements/" + requestId + "/submit", body);
      setFeedback("imgReplace.submitted");
      setFile(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl("");
      load();
    } catch (submitError) {
      setUploadError(submitError);
    } finally { setBusy(false); }
  }

  function reasonText(reason, otherReason) {
    return reason === "OTHER" && otherReason ? otherReason : t("imgReplace.reason." + reason);
  }

  return (
    <div>
      <PageHead title={t("imgReplace.pageTitle")} subtitle={t("imgReplace.pageSubtitle")} />
      <PageState loading={loading} error={error} onRetry={load}>
        {request && (
          <div className="pp-list">
            <section className="card">
              <h2>{reasonText(request.reason, request.other_reason)}</h2>
              <p>{request.patient_instructions}</p>
              <dl className="pp-details">
                <div><dt>{t("imgReplace.screeningDate")}</dt><dd>{formatDateTime(request.screening_date)}</dd></div>
                <div><dt>{t("imgReplace.requestDate")}</dt><dd>{formatDateTime(request.request_date || request.created_at)}</dd></div>
                <div><dt>{t("imgReplace.requestingDoctor")}</dt><dd>{request.requesting_doctor_name}</dd></div>
                <div><dt>{t("imgReplace.currentStatus")}</dt><dd>{t("imgReplace.status." + request.status)}
                  {request.status === "REPLACEMENT_SUBMITTED" && " · " + t("imgReplace.underReview")}
                </dd></div>
              </dl>
              <div className="pp-grid-2 image-replacement-preview-grid">
                <div><h3>{t("imgReplace.previousImage")}</h3><SecureImage resource={"image:" + request.original_image_id} alt={t("imgReplace.previousImage")} /></div>
                {request.replacement_image_id && <div><h3>{t("imgReplace.latestReplacement")}</h3>
                  <SecureImage resource={"image:" + request.replacement_image_id} alt={t("imgReplace.latestReplacement")} /></div>}
              </div>
            </section>

            {["IMAGE_REQUESTED", "ANOTHER_IMAGE_REQUIRED"].includes(request.status) && (
              <section className="card">
                <h3>{t("imgReplace.replaceTitle")}</h3>
                <p>{t("imgReplace.captureInstructions")}</p>
                <label className="btn btn-outline image-replacement-file">
                  <Icon name="camera" size={16} />{t("imgReplace.chooseImage")}
                  <input ref={inputRef} type="file" accept="image/jpeg,image/png" capture="environment" onChange={selectFile} />
                </label>
                {previewUrl && <div className="image-replacement-preview"><img src={previewUrl} alt={t("imgReplace.preview")} />
                  <p>{t("imgReplace.qualityStatus")}: {t("imgReplace.qualityAccepted")}</p>
                  <button type="button" className="btn btn-primary" onClick={submit} disabled={busy}>
                    <Icon name="upload" size={16} />{busy ? t("uploading") : t("imgReplace.retakePhoto")}
                  </button>
                </div>}
                {feedback && <p className="success-text" role="status">{t(feedback)}</p>}
                {uploadError && <p className="error-text" role="alert">{typeof uploadError === "string" ? t(uploadError) : errorMessage(uploadError, t)}</p>}
              </section>
            )}

            <section className="card">
              <h3>{t("imgReplace.history")}</h3>
              <ol className="image-replacement-history">
                {(request.history || []).map(function (event, index) {
                  return <li key={index}><strong>{t("imgReplace.status." + event.status)}</strong>
                    <time>{formatDateTime(event.created_at)}</time>
                    {event.reason && <p>{reasonText(event.reason, event.other_reason)}</p>}
                    {event.patient_instructions && <p>{event.patient_instructions}</p>}
                  </li>;
                })}
              </ol>
            </section>
          </div>
        )}
      </PageState>
      {warning && (
        <Modal title={t("imgReplace.notSuitable")} onClose={function () { URL.revokeObjectURL(warning.url); setWarning(null); }}>
          <div className="image-quality-warning">
            <img src={warning.url} alt={t("imgReplace.preview")} />
            <p>{t("imgReplace.rejectionHelp")}</p>
            <p><strong>{t("imgReplace.qualityStatus")}:</strong> {t("imgReplace.status.IMAGE_REQUESTED")}</p>
            <ul>{(warning.quality.reject ? [warning.quality.reject] : warning.quality.flags).map(function (flag) {
              return <li key={flag}>{t("qflag." + flag)}</li>;
            })}</ul>
            <p>{t("imgReplace.captureInstructions")}</p>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={function () { URL.revokeObjectURL(warning.url); setWarning(null); }}>{t("cancel")}</button>
              <button type="button" className="btn btn-primary" onClick={function () {
                URL.revokeObjectURL(warning.url); setWarning(null);
                window.setTimeout(function () { if (inputRef.current) inputRef.current.click(); }, 0);
              }}><Icon name="camera" size={16} />{t("imgReplace.retake")}</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default ImageReplacementPage;
