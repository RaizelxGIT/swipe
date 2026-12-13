import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useSession } from '../session.jsx';
import { Link, nav, useSearchParams } from '../router.jsx';
import { groupByDay, lagosDate } from '../lib/format.js';
import { store } from '../lib/storage.js';
import { fromPreset, sameSearch, toPreset, usePresets } from '../lib/presets.js';
import { useToast } from '../toast.jsx';
import { EventCard, EventSkeleton } from '../components/ui.jsx';
import Icon from '../components/Icons.jsx';
import Logo from '../components/Logo.jsx';
import Sheet from '../components/Sheet.jsx';

function datePresets() {
  const dow = new Date(Date.now() + 3600000).getUTCDay(); // 0 Sun .. 6 Sat in Lagos
  const sat = dow === 6 ? 0 : dow === 0 ? -1 : 6 - dow, sun = dow === 0 ? 0 : sat + 1;
  return { today: [lagosDate(0), lagosDate(0)], weekend: [lagosDate(sat), lagosDate(sun)], week: [lagosDate(0), lagosDate(7)], month: [lagosDate(0), lagosDate(30)] };
}
const DATE_CHIPS = [['today', 'Today'], ['weekend', 'This weekend'], ['week', 'Next 7 days'], ['month', 'Next 30 days']];

// Remembers the feed, so coming back from an event lands on the same spot instead of reloading from the top.
const memo = { key: '', items: [], page: 0, pages: 1, total: 0, y: 0 };

// The first page of a few recent searches is also saved on the device, so the feed appears at once after a reload (or while a
// sleeping server wakes up) and is refreshed behind the scenes.
const FEED = 'swipe_feed';
const readFeed = k => { const v = store.get(FEED, {})[k]; return v && Date.now() - v.at < 24 * 3600000 ? v : null; };
function writeFeed(k, d) {
  const all = { ...store.get(FEED, {}), [k]: { items: d.events, pages: d.pages, total: d.total, at: Date.now() } };
  const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 5);
  store.set(FEED, Object.fromEntries(keep));
}

export default function Discover() {
  const { cfg } = useSession();
  const [params, setParams] = useSearchParams();
  const f = useMemo(() => ({ q: params.get('q') || '', city: params.get('city') || '', category: params.get('category') || '', from: params.get('from') || '', to: params.get('to') || '', free: params.get('free') === '1' ? '1' : '' }), [params]);
  const presets = useMemo(datePresets, []);
  const saved = usePresets();
  const toast = useToast();
  const applySaved = p => { const x = fromPreset(p, presets); store.set('swipe_city', x.city); setParams(Object.fromEntries(Object.entries(x).filter(([, v]) => v))); };
  const dateOn = k => f.from === presets[k][0] && f.to === presets[k][1];
  const set = useCallback(patch => setParams({ ...f, ...patch }), [f, setParams]);

  // A city picked once is remembered (the "proximity" default); it is always visible as a chip and one tap to clear.
  const first = useRef(true);
  useEffect(() => {
    if (!first.current) return;
    first.current = false;
    if (!params.toString() && store.get('swipe_city', '')) setParams({ city: store.get('swipe_city', '') });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- search box: updates the feed as you type, without filling the browser history ---- */
  const [q, setQ] = useState(f.q);
  useEffect(() => { setQ(f.q); }, [f.q]);
  useEffect(() => {
    const t = setTimeout(() => { if (q.trim() !== f.q) set({ q: q.trim() }); }, 350);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- the feed: pages are appended as you scroll ---- */
  const key = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const restored = memo.key === key && memo.page > 0;
  const seed0 = restored ? null : readFeed(key);
  const [st, setSt] = useState(restored ? { items: memo.items, page: memo.page, pages: memo.pages, total: memo.total, loading: false, error: null } : { items: seed0 ? seed0.items : [], page: 0, pages: 1, total: seed0 ? seed0.total : 0, loading: true, error: null });
  const busy = useRef(false);
  const keyRef = useRef(key); keyRef.current = key;

  const load = useCallback(async (page, k) => {
    if (busy.current) return;
    busy.current = true;
    setSt(s => ({ ...s, loading: true, error: null }));
    try {
      const qs = new URLSearchParams(k); if (page > 1) qs.set('page', page);
      const d = await api('/api/events?' + qs.toString());
      if (page === 1) writeFeed(k, d);
      if (keyRef.current !== k) return; // the filters changed while this was loading
      setSt(s => {
        const items = page === 1 ? d.events : [...s.items, ...d.events.filter(e => !s.items.some(x => x.id === e.id))];
        Object.assign(memo, { key: k, items, page: d.page, pages: d.pages, total: d.total });
        return { items, page: d.page, pages: d.pages, total: d.total, loading: false, error: null };
      });
    } catch (e) { if (keyRef.current === k) setSt(s => ({ ...s, loading: false, error: e })); }
    finally { busy.current = false; }
  }, []);

  const skipFirst = useRef(restored);
  useEffect(() => {
    if (skipFirst.current) { skipFirst.current = false; return; }
    busy.current = false;
    const seed = readFeed(key); // show what we saw last time straight away, then refresh it
    setSt({ items: seed ? seed.items : [], page: 0, pages: 1, total: seed ? seed.total : 0, loading: true, error: null });
    load(1, key);
  }, [key, load]);

  useLayoutEffect(() => { if (restored && nav.pop) window.scrollTo(0, memo.y); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sentinel = useRef(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || st.loading || st.error || st.page >= st.pages) return undefined;
    const io = new IntersectionObserver(es => { if (es[0].isIntersecting) load(st.page + 1, keyRef.current); }, { rootMargin: '700px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [st.page, st.pages, st.loading, st.error, load]);

  const [sheet, setSheet] = useState(false);
  const activeCount = [f.city, f.category, f.free, f.from || f.to].filter(Boolean).length;
  const filtered = activeCount || f.q;
  const groups = useMemo(() => groupByDay(st.items), [st.items]);
  const clear = () => { store.set('swipe_city', ''); setQ(''); setParams({}); };

  return (
    <div onClickCapture={() => { memo.y = window.scrollY; }}>
      <section className="hello"><h1>Find what’s on.</h1><p>Parties, ceremonies, concerts and more. Get your ticket in a tap.</p></section>
      <div className="dhead">
        <form className="searchrow" role="search" onSubmit={e => { e.preventDefault(); set({ q: q.trim() }); e.currentTarget.querySelector('input')?.blur(); }}>
          <label className="search"><span className="sr">Search events</span><Icon name="search" />
            <input name="q" type="search" enterKeyHint="search" placeholder="Search events, venues, artists" value={q} maxLength={60} autoComplete="off" onChange={e => setQ(e.target.value)} />
          </label>
          <button type="button" className="filterbtn" aria-label={activeCount ? `Filters, ${activeCount} on` : 'Filters'} onClick={() => setSheet(true)}><Icon name="sliders" />{activeCount ? <b>{activeCount}</b> : null}</button>
        </form>
        <div className="chips" aria-label="Quick filters">
          {saved.presets.slice(0, 4).map(p => { const on = sameSearch(fromPreset(p, presets), f); return <button key={p.id} type="button" className={`chip ${on ? 'on' : ''}`} onClick={() => (on ? clear() : applySaved(p))}><Icon name="bookmark" />{p.name}</button>; })}
          <button type="button" className={`chip cityc ${f.city ? 'on' : ''}`} onClick={() => setSheet(true)}><Icon name="pin" />{f.city || 'Anywhere'}</button>
          <button type="button" className={`chip ${dateOn('today') ? 'on' : ''}`} onClick={() => set(dateOn('today') ? { from: '', to: '' } : { from: presets.today[0], to: presets.today[1] })}>Today</button>
          <button type="button" className={`chip ${dateOn('weekend') ? 'on' : ''}`} onClick={() => set(dateOn('weekend') ? { from: '', to: '' } : { from: presets.weekend[0], to: presets.weekend[1] })}>This weekend</button>
          <button type="button" className={`chip ${f.free ? 'on' : ''}`} onClick={() => set({ free: f.free ? '' : '1' })}>Free</button>
          {cfg.categories.map(c => <button key={c.id} type="button" className={`chip ${f.category === c.id ? 'on' : ''}`} onClick={() => set({ category: f.category === c.id ? '' : c.id })}>{c.label}</button>)}
        </div>
      </div>

      <div id="results" aria-busy={st.loading}>
        {st.error && !st.items.length ? (
          <div className="emptybox"><h2>Couldn’t load events</h2><p>{st.error.message}</p><button className="btn" type="button" onClick={() => { busy.current = false; load(1, key); }}>Try again</button></div>
        ) : st.loading && !st.items.length ? (
          <div className="evgrid" style={{ marginTop: 14 }}><EventSkeleton /><EventSkeleton /><EventSkeleton /></div>
        ) : st.items.length ? (
          <>
            <div className="resbar"><span>{st.total} event{st.total === 1 ? '' : 's'}{filtered ? ' match' : ' coming up'}</span>{filtered ? <button type="button" onClick={clear}>Clear all</button> : null}</div>
            <div className="feed">
              {groups.map(g => (
                <section className="day" key={g.label}><h2>{g.label}</h2><div className="evgrid">{g.events.map(e => <EventCard key={e.id} e={e} />)}</div></section>
              ))}
            </div>
            <div ref={sentinel} className="more" aria-live="polite">
              {st.error ? <button className="btn ghost small" type="button" onClick={() => { busy.current = false; load(st.page + 1, key); }}>Couldn’t load more. Try again</button>
                : st.page < st.pages ? <EventSkeleton /> : st.items.length > 6 ? 'You’re all caught up' : null}
            </div>
          </>
        ) : (
          <div className="emptybox">
            <Logo variant="mark" height={54} className="mk" />
            {filtered ? <><h2>Nothing matches yet</h2><p>Try another date, a different city or fewer filters.</p><button className="btn" type="button" onClick={clear}>Clear filters</button></>
              : <><h2>No events yet</h2><p>Be the first to put something on.</p><Link className="btn" to="/signup">Host an event</Link></>}
          </div>
        )}
      </div>

      {sheet ? <FilterSheet f={f} cfg={cfg} presets={presets} saved={saved} toast={toast} applySaved={p => { applySaved(p); setSheet(false); }} onClose={() => setSheet(false)} onApply={next => { store.set('swipe_city', next.city || ''); set(next); setSheet(false); }} onClear={() => { clear(); setSheet(false); }} /> : null}
    </div>
  );
}

function FilterSheet({ f, cfg, presets, saved, toast, applySaved, onClose, onApply, onClear }) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [d, setD] = useState({ city: f.city, category: f.category, free: f.free, from: f.from, to: f.to });
  const on = k => d.from === presets[k][0] && d.to === presets[k][1];
  const anyDate = !d.from && !d.to;
  const current = { q: f.q, city: d.city, category: d.category, free: d.free, from: d.from, to: d.to };
  const canSave = !!(current.q || current.city || current.category || current.free || current.from || current.to);
  async function save() {
    setSaving(true);
    try { await saved.add(name, toPreset(current, presets)); setName(''); toast('Search saved'); }
    catch (e) { toast(e.message); }
    setSaving(false);
  }
  return (
    <Sheet compact title="Filters" onClose={onClose} footer={<><button className="btn ghost" type="button" onClick={onClear}>Clear all</button><button className="btn" type="button" onClick={() => onApply(d)}>Show events</button></>}>
      {saved.presets.length ? (
        <div className="fgroup"><b>Saved searches</b>
          <div className="wrapchips scroll">
            {saved.presets.map(p => <span key={p.id} className="savedchip"><button type="button" onClick={() => applySaved(p)}><Icon name="bookmark" />{p.name}</button><button type="button" className="x" aria-label={`Delete ${p.name}`} onClick={() => saved.remove(p.id)}>×</button></span>)}
          </div>
        </div>
      ) : null}
      <div className="fgroup"><b>Where</b>
        <div className="wrapchips scroll">
          <button type="button" className={`chip ${!d.city ? 'on' : ''}`} onClick={() => setD({ ...d, city: '' })}>Anywhere</button>
          {cfg.cities.map(c => <button key={c} type="button" className={`chip ${d.city === c ? 'on' : ''}`} onClick={() => setD({ ...d, city: c })}>{c}</button>)}
        </div>
      </div>
      <div className="fgroup"><b>When</b>
        <div className="wrapchips scroll">
          <button type="button" className={`chip ${anyDate ? 'on' : ''}`} onClick={() => setD({ ...d, from: '', to: '' })}>Any date</button>
          {DATE_CHIPS.map(([k, label]) => <button key={k} type="button" className={`chip ${on(k) ? 'on' : ''}`} onClick={() => setD({ ...d, from: presets[k][0], to: presets[k][1] })}>{label}</button>)}
        </div>
        <div className="two"><label>From<input type="date" value={d.from} onChange={e => setD({ ...d, from: e.target.value })} /></label><label>To<input type="date" value={d.to} min={d.from || undefined} onChange={e => setD({ ...d, to: e.target.value })} /></label></div>
      </div>
      <div className="fgroup"><b>Price</b>
        <div className="wrapchips">
          <button type="button" className={`chip ${!d.free ? 'on' : ''}`} onClick={() => setD({ ...d, free: '' })}>Any price</button>
          <button type="button" className={`chip ${d.free ? 'on' : ''}`} onClick={() => setD({ ...d, free: '1' })}>Free only</button>
        </div>
      </div>
      <div className="fgroup"><b>Type of event</b>
        <div className="wrapchips scroll">
          <button type="button" className={`chip ${!d.category ? 'on' : ''}`} onClick={() => setD({ ...d, category: '' })}>All</button>
          {cfg.categories.map(c => <button key={c.id} type="button" className={`chip ${d.category === c.id ? 'on' : ''}`} onClick={() => setD({ ...d, category: c.id })}>{c.label}</button>)}
        </div>
      </div>
      {canSave ? (
        <div className="fgroup"><b>Save this search</b>
          <div className="savebar"><input value={name} maxLength={40} placeholder="Name it, e.g. Lagos weekends" onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (name.trim()) save(); } }} /><button className="btn ghost" type="button" disabled={saving || !name.trim()} onClick={save}>Save</button></div>
          <p className="hint" style={{ marginTop: 6 }}>Kept on this device, and on your account when you’re logged in.</p>
        </div>
      ) : null}
    </Sheet>
  );
}
