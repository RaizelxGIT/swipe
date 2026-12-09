// A tiny History-API router (no dependency). Routes are matched top to bottom; ":name" captures a path segment.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

// true when the last navigation was the browser's back/forward button (pages use it to restore their scroll position)
export const nav = { pop: false };
const RouterCtx = createContext(null);
const ParamsCtx = createContext({});

export function Router({ children }) {
  const [loc, setLoc] = useState({ pathname: location.pathname, search: location.search });
  useEffect(() => {
    const onPop = () => { nav.pop = true; setLoc({ pathname: location.pathname, search: location.search }); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const navigate = useCallback((to, { replace = false, scroll = true } = {}) => {
    nav.pop = false;
    const url = new URL(to, location.origin);
    history[replace ? 'replaceState' : 'pushState'](null, '', url.pathname + url.search + url.hash);
    setLoc({ pathname: url.pathname, search: url.search });
    if (scroll) window.scrollTo(0, 0);
  }, []);
  const value = useMemo(() => ({ ...loc, navigate }), [loc, navigate]);
  return <RouterCtx.Provider value={value}>{children}</RouterCtx.Provider>;
}

export const useRouter = () => useContext(RouterCtx);
export const useNavigate = () => useContext(RouterCtx).navigate;
export const useLocation = () => { const { pathname, search } = useContext(RouterCtx); return { pathname, search }; };
export const useParams = () => useContext(ParamsCtx);
export function useSearchParams() {
  const { search, pathname, navigate } = useContext(RouterCtx);
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const set = useCallback((next, opts = { replace: true, scroll: false }) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v !== '' && v !== undefined && v !== null) p.set(k, v);
    const qs = p.toString();
    navigate(pathname + (qs ? '?' + qs : ''), opts);
  }, [navigate, pathname]);
  return [params, set];
}

export function Link({ to, replace, children, onClick, ...rest }) {
  const { navigate } = useContext(RouterCtx);
  return (
    <a href={to} {...rest} onClick={e => {
      onClick?.(e);
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || rest.target === '_blank') return;
      if (/^https?:/.test(to) && !to.startsWith(location.origin)) return;
      e.preventDefault(); navigate(to, { replace });
    }}>{children}</a>
  );
}

export function Navigate({ to, replace = true }) {
  const { navigate } = useContext(RouterCtx);
  useEffect(() => { navigate(to, { replace }); }, [to]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function match(pattern, pathname) {
  const a = pattern.split('/').filter(Boolean), b = pathname.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

// routes: [{ path, element, ... }]; wrap(route, element) lets the app add guards and layouts
export function Routes({ routes, fallback, wrap = (_r, el) => el }) {
  const { pathname } = useContext(RouterCtx);
  for (const r of routes) {
    const params = match(r.path, pathname);
    if (params) return <ParamsCtx.Provider value={params}>{wrap(r, r.element)}</ParamsCtx.Provider>;
  }
  return fallback;
}
