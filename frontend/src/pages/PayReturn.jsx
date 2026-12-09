// Payment gateways (Paystack, Interswitch) send buyers back here (/pay/return?reference=...).
// We confirm the payment with our own server, which asks the gateway directly, then show the ticket.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Link, Navigate, useNavigate, useSearchParams } from '../router.jsx';
import { saveCodes } from '../lib/storage.js';

const REF = /^SW-[a-f0-9]{24}$/;
const TRIES = 12; // a card payment can take a little while to settle; we wait about 40 seconds before asking the buyer to check again

export default function PayReturn() {
  const [params] = useSearchParams();
  const ref = params.get('reference') || params.get('trxref') || '';
  if (!REF.test(ref)) return <Navigate to="/" />;
  return <Confirm refId={ref} />;
}

function Confirm({ refId }) {
  const navigate = useNavigate();
  const [state, setState] = useState({ failed: false, message: '', pending: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setState({ failed: false, message: '', pending: false });
    (async () => {
      for (let i = 0; i < TRIES && alive; i++) {
        try {
          const r = await api(`/api/orders/${encodeURIComponent(refId)}/verify`, { method: 'POST', body: {} });
          const codes = r.tickets.map(t => t.code);
          saveCodes(codes);
          if (alive) navigate(`/ticket/${codes[0]}?new=${codes.length}`, { replace: true });
          return;
        } catch (e) {
          const processing = e.status === 409 && /processing/i.test(e.message);
          if (processing && i < TRIES - 1) { await new Promise(r => setTimeout(r, 3500)); continue; }
          if (alive) setState({ failed: true, message: e.message, pending: processing });
          return;
        }
      }
    })();
    return () => { alive = false; };
  }, [refId, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state.failed) return <div className="panel narrow paying" role="status"><div className="spin" /><h2>Confirming your payment…</h2><p className="note">This takes a few seconds. Please don’t close this page.</p></div>;
  return (
    <div className="panel narrow">
      <h2>{state.pending ? 'Still waiting on your bank' : 'We couldn’t confirm that payment'}</h2>
      <p>{state.message}</p>
      <p className="note">{state.pending ? 'Some payments take a few minutes to go through.' : 'If money left your account, wait a minute and check again.'} Your ticket is issued as soon as the payment is confirmed. Keep this page open, or come back to it, to see your ticket.</p>
      <div className="actions"><button className="btn" type="button" onClick={() => setAttempt(a => a + 1)}>Check again</button><Link className="btn ghost" to="/">Back to events</Link></div>
    </div>
  );
}
