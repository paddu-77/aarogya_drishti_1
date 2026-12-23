import { useCallback, useEffect, useState } from "react";
import api from "./api";

// Loads one API resource. The raw error is kept so the page can translate it in the current language.
function useFetch(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(function () {
    setLoading(true);
    setError(null);
    return api.get(url)
      .then(function (r) { setData(r.data); })
      .catch(function (e) { setError(e); })
      .finally(function () { setLoading(false); });
  }, [url]);

  useEffect(function () { reload(); }, [reload]);
  return { data: data, error: error, loading: loading, reload: reload };
}
export default useFetch;
