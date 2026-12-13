import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setUnauthorizedHandler } from './api.js';
import { cache } from './lib/cache.js';
import { store } from './lib/storage.js';

const SessionCtx = createContext(null);
export const useSession = () => useContext(SessionCtx);

// Holds who is signed in and the public config (categories, cities, tiers, Google client id).
export function SessionProvider({ children }) {
  // What we knew last time (who was signed in, the config) lets the app open instantly even while a sleeping server wakes up.
  // It is only a starting point: the server's answer replaces it a moment later.
  const boot = useMemo(() => store.get('swipe_boot', null), []);
  const [me, setMe] = useState(boot ? boot.me : null);
  const [cfg, setCfg] = useState(boot && boot.cfg ? boot.cfg : { categories: [], cities: [], tiers: [], googleClientId: null, paystackEnabled: false, ticketEmails: false });
  const [ready, setReady] = useState(!!(boot && boot.cfg));
  cache.setScope(me ? me.id : 'anon');

  useEffect(() => {
    Promise.allSettled([api('/api/auth/me'), api('/api/config')]).then(([m, c]) => {
      if (m.status === 'fulfilled') setMe(m.value.user);
      if (c.status === 'fulfilled') setCfg(c.value);
      setReady(true);
    });
  }, []);
  useEffect(() => { setUnauthorizedHandler(() => setMe(null)); }, []);
  useEffect(() => { if (ready) store.set('swipe_boot', { me, cfg }); }, [me, cfg, ready]);

  const refreshMe = useCallback(async () => { try { const r = await api('/api/auth/me'); setMe(r.user); return r.user; } catch { return null; } }, []);
  const logout = useCallback(async () => { try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch { /* already signed out */ } setMe(null); }, []);
  const tierName = useCallback(n => (cfg.tiers[n - 1] || { name: 'Starter' }).name, [cfg]);
  const value = useMemo(() => ({ me, setMe, cfg, ready, refreshMe, logout, tierName }), [me, cfg, ready, refreshMe, logout, tierName]);
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}
