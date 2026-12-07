import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAsync } from '../hooks.js';
import { useSession } from '../session.jsx';
import { useSearchParams, Link } from '../router.jsx';
import { lagosDate } from '../lib/format.js';
import { EventCard } from '../components/ui.jsx';

function datePresets() {
  const dow = new Date(Date.now() + 3600000).getUTCDay(); // 0 Sun .. 6 Sat in Lagos
  const sat = dow === 6 ? 0 : dow === 0 ? -1 : 6 - dow, sun = dow === 0 ? 0 : sat + 1;
  return { today: [lagosDate(0), lagosDate(0)], weekend: [lagosDate(sat), lagosDate(sun)], week: [lagosDate(0), lagosDate(7)], month: [lagosDate(0), lagosDate(30)] };
}
const DATE_CHIPS = [['today', 'Today'], ['weekend', 'This weekend'], ['week', 'Next 7 days'], ['month', 'Next 30 days']];

export default function Discover() {
  const { cfg } = useSession();
  const [params, setParams] = useSearchParams();
  const f = { q: params.get('q') || '', city: params.get('city') || '', category: params.get('category') || '', from: params.get('from') || '', to: params.get('to') || '', free: params.get('free') === '1' ? '1' : '', page: Math.max(1, parseInt(params.get('page'), 10) || 1) };
  const [form, setForm] = useState({ q: f.q, city: f.city, from: f.from, to: f.to });
  useEffect(() => { setForm({ q: f.q, city: f.city, from: f.from, to: f.to }); }, [f.q, f.city, f.from, f.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const presets = useMemo(datePresets, []);
  const setFilters = patch => setParams({ ...f, page: '', ...patch });

  const qs = new URLSearchParams(Object.entries({ q: f.q, city: f.city, category: f.category, from: f.from, to: f.to, free: f.free, page: f.page > 1 ? f.page : '' }).filter(([, v]) => v)).toString();
  const { data, error, loading } = useAsync(() => api('/api/events?' + qs), [qs]);
  const filtered = f.q || f.city || f.category || f.from || f.to || f.free;
  const dateOn = k => f.from === presets[k][0] && f.to === presets[k][1];

  return (
    <>
      <section className="hero"><h1>Find what’s on.</h1><p>Parties, ceremonies, concerts and more. Search by place and date, then get your ticket in a tap.</p></section>
      <form className="searchbar" id="sf" role="search" onSubmit={e => { e.preventDefault(); setFilters({ q: form.q.trim(), city: form.city.trim(), from: form.from, to: form.to }); }}>
        <label className="wide">Search<input name="q" type="search" placeholder="Event, venue or keyword" value={form.q} maxLength={60} onChange={e => setForm({ ...form, q: e.target.value })} /></label>
        <label>City<input name="city" list="cities" placeholder="Any city" value={form.city} maxLength={40} autoComplete="off" onChange={e => setForm({ ...form, city: e.target.value })} /></label>
        <label>From<input name="from" type="date" value={form.from} onChange={e => setForm({ ...form, from: e.target.value })} /></label>
        <label>To<input name="to" type="date" value={form.to} onChange={e => setForm({ ...form, to: e.target.value })} /></label>
        <button className="btn go" type="submit">Search</button>
        <datalist id="cities">{cfg.cities.map(c => <option key={c} value={c} />)}</datalist>
      </form>
      <div className="chips" aria-label="Quick dates">
        <button type="button" className={`chip ${!f.from && !f.to ? 'on' : ''}`} onClick={() => setFilters({ from: '', to: '' })}>Any date</button>
        {DATE_CHIPS.map(([k, label]) => <button key={k} type="button" className={`chip ${dateOn(k) ? 'on' : ''}`} onClick={() => setFilters({ from: presets[k][0], to: presets[k][1] })}>{label}</button>)}
        <button type="button" className={`chip ${f.free ? 'on' : ''}`} onClick={() => setFilters({ free: f.free ? '' : '1' })}>Free only</button>
      </div>
      <div className="chips" aria-label="Categories">
        <button type="button" className={`chip ${f.category ? '' : 'on'}`} onClick={() => setFilters({ category: '' })}>All categories</button>
        {cfg.categories.map(c => <button key={c.id} type="button" className={`chip ${f.category === c.id ? 'on' : ''}`} onClick={() => setFilters({ category: c.id })}>{c.label}</button>)}
      </div>
      <div id="results">
        {loading && !data ? <p className="empty">Searching…</p> : error && !data ? <p className="empty">{error.message}</p> : data && data.events.length ? (
          <>
            <div className="results-head"><span>{data.total} event{data.total === 1 ? '' : 's'}{filtered ? ' match your search' : ' coming up'}</span></div>
            <div className="evgrid">{data.events.map(e => <EventCard key={e.id} e={e} />)}</div>
            {data.pages > 1 ? (
              <div className="pager">
                <button className="btn ghost small" disabled={f.page <= 1} onClick={() => { setParams({ ...f, page: f.page - 1 }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Previous</button>
                <span>Page {data.page} of {data.pages}</span>
                <button className="btn ghost small" disabled={f.page >= data.pages} onClick={() => { setParams({ ...f, page: f.page + 1 }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Next</button>
              </div>
            ) : null}
          </>
        ) : <p className="empty">{filtered ? 'No events match that search. Try another date, city or category.' : <>No events yet. Be the first to <Link to="/signup">host one</Link>.</>}</p>}
      </div>
    </>
  );
}
