// Saved searches. Every device keeps its own copy in local storage; signed-in people also keep them on their account, so they
// follow them to every device. A search is saved as words ("this weekend"), not fixed dates, so it never goes stale.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { store } from './storage.js';
import { useSession } from '../session.jsx';

const KEY = 'swipe_presets';
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
const local = () => store.get(KEY, []).filter(p => p && typeof p.id === 'string' && p.name && p.filters);

// current filters + the date chips -> what gets saved
export function toPreset(f, datePresets) {
  const when = Object.keys(datePresets).find(k => f.from === datePresets[k][0] && f.to === datePresets[k][1]) || '';
  return { q: f.q || '', city: f.city || '', category: f.category || '', free: f.free ? '1' : '', when, from: when ? '' : f.from || '', to: when ? '' : f.to || '' };
}
// saved search -> the filters the page uses
export function fromPreset(p, datePresets) {
  const x = p.filters, range = x.when && datePresets[x.when] ? datePresets[x.when] : [x.from || '', x.to || ''];
  return { q: x.q || '', city: x.city || '', category: x.category || '', free: x.free || '', from: range[0], to: range[1] };
}
export const sameSearch = (a, b) => ['q', 'city', 'category', 'free', 'from', 'to'].every(k => (a[k] || '') === (b[k] || ''));

export function usePresets() {
  const { me } = useSession();
  const [list, setList] = useState(local);
  const keep = next => { setList(next); store.set(KEY, next); };

  // Logging in (or opening the page while logged in): merge this device's searches into the account and use the account's list.
  useEffect(() => {
    if (!me) { setList(local()); return undefined; }
    let alive = true;
    (async () => {
      try {
        const mine = local();
        const r = mine.length ? await api('/api/presets/sync', { method: 'POST', body: { presets: mine } }) : await api('/api/presets');
        if (alive) keep(r.presets);
      } catch { /* offline or signed out meanwhile: keep the device copy */ }
    })();
    return () => { alive = false; };
  }, [me && me.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = useCallback(async (name, filters) => {
    const clean = name.trim();
    if (!clean) throw new Error('Give this search a name.');
    if (list.some(p => p.name.toLowerCase() === clean.toLowerCase())) throw new Error('You already have a saved search with that name.');
    if (list.length >= 12) throw new Error('You can save up to 12 searches. Delete one first.');
    const preset = { id: newId(), name: clean.slice(0, 40), filters, createdAt: new Date().toISOString() };
    if (me) { const r = await api('/api/presets', { method: 'POST', body: preset }); keep([...list, r.preset]); return r.preset; }
    keep([...list, preset]); return preset;
  }, [list, me]);

  const remove = useCallback(async id => {
    keep(list.filter(p => p.id !== id));
    if (me) api('/api/presets/' + id, { method: 'DELETE' }).catch(() => {});
  }, [list, me]);

  return { presets: list, add, remove };
}
