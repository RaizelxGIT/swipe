import { useCallback, useEffect, useRef, useState } from 'react';
import { cache } from './lib/cache.js';

// A small string fingerprint of the loader function and what it depends on, so the same call always finds the same saved answer.
const keyOf = (fn, deps, custom) => `${cache.scope()}|${custom || fn.toString()}|${JSON.stringify(deps)}`;

// Loads data when the dependencies change.
//  - Pages you have opened before show their last data straight away and refresh in the background (no spinner, no flash).
//  - While reloading, the previous data stays on screen.
//  - { cache: false } turns the saved copy off for screens where a stale number would be risky (money, edit forms).
export function useAsync(fn, deps, opts = {}) {
  const useCache = opts.cache !== false;
  const key = keyOf(fn, deps, opts.key);
  const hit = useCache ? cache.get(key) : undefined;
  const [state, setState] = useState(() => (hit ? { loading: false, data: hit.data, error: null } : { loading: true, data: null, error: null }));
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn); fnRef.current = fn;
  const first = useRef(true);
  useEffect(() => {
    let alive = true;
    const saved = useCache ? cache.get(key) : undefined;
    if (saved && first.current === false) setState({ loading: false, data: saved.data, error: null }); // moved to a page we've seen: show it now
    else if (!saved) setState(s => ({ ...s, loading: true, error: null }));
    first.current = false;
    Promise.resolve().then(() => fnRef.current()).then(
      data => { if (useCache) cache.set(key, data); if (alive) setState({ loading: false, data, error: null }); },
      error => alive && setState(s => ({ loading: false, data: s.data, error }))
    );
    return () => { alive = false; };
  }, [key, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = useCallback(() => setTick(t => t + 1), []);
  return { ...state, reload };
}

export function useDebounced(value, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
