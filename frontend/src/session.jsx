import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setUnauthorizedHandler } from './api.js';

const SessionCtx = createContext(null);
export const useSession = () => useContext(SessionCtx);

// Holds who is signed in and the public config (categories, cities, tiers, Google client id).
export function SessionProvider({ children }) {
  const [me, setMe] = useState(null);
  const [cfg, setCfg] = useState({ categories: [], cities: [], tiers: [], refundCutoffOptions: [], googleClientId: null, paystackEnabled: false });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    Promise.allSettled([api('/api/auth/me'), api('/api/config')]).then(([m, c]) => {
      if (m.status === 'fulfilled') setMe(m.value.user);
      if (c.status === 'fulfilled') setCfg(c.value);
      setReady(true);
    });
  }, []);
  useEffect(() => { setUnauthorizedHandler(() => setMe(null)); }, []);

  const refreshMe = useCallback(async () => { try { const r = await api('/api/auth/me'); setMe(r.user); return r.user; } catch { return null; } }, []);
  const logout = useCallback(async () => { try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch { /* already signed out */ } setMe(null); }, []);
  const tierName = useCallback(n => (cfg.tiers[n - 1] || { name: 'Starter' }).name, [cfg]);
  const value = useMemo(() => ({ me, setMe, cfg, ready, refreshMe, logout, tierName }), [me, cfg, ready, refreshMe, logout, tierName]);
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}
