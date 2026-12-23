// Private files (oral images, pathology reports) are opened through short-lived signed URLs.
// The API checks access, then returns a URL valid for ~2 minutes that does not contain the login token.
import api, { API_URL } from "./api";

// resource: "image:<id>" or "report:<id>"
export async function signedUrl(resource) {
  const r = await api.get("/files/sign", { params: { resource: resource } });
  return API_URL + r.data.url;
}

// Opens a report/image in a new tab. The tab is opened synchronously (avoids popup blockers) and navigated once signed.
export async function openSecureFile(resource) {
  const win = window.open("", "_blank", "noopener");
  try {
    const url = await signedUrl(resource);
    if (win) win.location.href = url; else window.location.href = url;
  } catch (e) {
    if (win) win.close();
    throw e;
  }
}
