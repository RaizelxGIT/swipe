// Paystack sends buyers back here (/pay/return?reference=...). We confirm the payment with the API, then show the ticket.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Link, Navigate, useNavigate, useSearchParams } from '../router.jsx';
import { saveCodes } from '../lib/storage.js';

const REF = /^SW-[a-f0-9]{24}$/;

export default function PayReturn() {
  const [params] = useSearchParams();
  const ref = params.get('reference') || params.get('trxref') || '';
  if (!REF.test(ref)) return <Navigate to="/" />;
  return <Confirm refId={ref} />;
}

function Confirm({ refId }) {
  const navigate = useNavigate();
  const [state, setState] = useState({ failed: false, message: '' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setState({ failed: false, message: '' });
    (async () => {
      for (let i = 0; i < 6 && alive; i++) {
        try {
          const r = await api(`/api/orders/${encodeURIComponent(refId)}/verify`, { method: 'POST', body: {} });
          const codes = r.tickets.map(t => t.code);
          saveCodes(codes);
          if (alive) navigate(`/ticket/${codes[0]}?new=${codes.length}`, { replace: true });
          return;
        } catch (e) {
          if (e.status === 409 && /processing/i.test(e.message) && i < 5) { await new Promise(r => setTimeout(r, 3000)); continue; }
          if (alive) setState({ failed: true, message: e.message });
          return;
        }
      }
    })();
    return () => { alive = false; };
  }, [refId, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state.failed) return <div className="panel narrow"><h2>Confirming your payment…</h2><p className="note">This takes a few seconds. Please don’t close this page.</p></div>;
  return (
    <div className="panel narrow"><h2>We couldn’t confirm that payment</h2><p>{state.message}</p>
      <p className="note">If money left your account, wait a minute and check again. Your ticket is issued automatically once Paystack confirms it.</p>
      <button className="btn" type="button" onClick={() => setAttempt(a => a + 1)}>Check again</button> <Link className="btn ghost" to="/">Back to events</Link></div>
  );
}
