import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

/** Loads `path` and loads it again whenever it changes. The last answer stays on screen while the next one loads. */
export function useApi(path) {
  const [state, setState] = useState({});
  const [round, setRound] = useState(0);
  useEffect(() => {
    let stale = false;                                 // a slow answer to an older question must not replace a newer one
    api(path).then((data) => { if (!stale) setState({ data }); }, (err) => { if (!stale) setState({ error: err.message }); });
    return () => { stale = true; };
  }, [path, round]);
  return { ...state, reload: useCallback(() => setRound((n) => n + 1), []) };
}
