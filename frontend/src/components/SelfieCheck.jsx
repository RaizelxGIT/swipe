// The selfie check used inside the identity (KYC) form.
//   1. We ask the server for a fresh, random sequence of actions (different every time).
//   2. The person centres their face, then does each action when asked. The face model runs on the phone.
//   3. One small photo per action is kept as evidence, then the selfie itself is taken while they hold still.
// The result is submitted with the KYC form; the server checks it against the challenge it issued and admins review the photos.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { ACTIONS, LivenessSession, detectFrame, grabFrame, loadEngine } from '../lib/liveness.js';
import Icon from './Icons.jsx';

const CUE = { turn_left: ['arrowL', 'left'], turn_right: ['arrowR', 'right'], blink: ['eye', ''], open_mouth: ['mouth', ''] };
const MAX_SESSION_MS = 270000; // the server rejects sessions longer than 5 minutes

function cameraError(e) {
  if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.';
  if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) return 'We couldn’t find a front camera on this device.';
  if (e && e.name === 'NotReadableError') return 'The camera is being used by another app. Close it and try again.';
  return e && e.message ? e.message : 'The camera could not be started.';
}

export default function SelfieCheck({ onDone, onClose }) {
  const [stage, setStage] = useState('intro'); // intro | starting | running | review | error
  const [error, setError] = useState('');
  const [ui, setUi] = useState({ phase: 'center', message: 'Centre your face in the oval', hint: '', tone: 'idle', done: 0, action: null, hold: 0 });
  const [flash, setFlash] = useState(0);
  const [steps, setSteps] = useState([]);
  const [result, setResult] = useState(null);
  const video = useRef(null), view = useRef(null), run = useRef({ alive: false, stream: null });

  const stopCamera = useCallback(() => {
    run.current.alive = false;
    const s = run.current.stream; if (s) s.getTracks().forEach(t => t.stop());
    run.current.stream = null;
  }, []);
  useEffect(() => { document.body.classList.add('lock'); return () => { document.body.classList.remove('lock'); stopCamera(); }; }, [stopCamera]);
  useEffect(() => { const k = e => { if (e.key === 'Escape') { stopCamera(); onClose(); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose, stopCamera]);

  const fail = useCallback(msg => { stopCamera(); setError(msg); setStage('error'); }, [stopCamera]);

  async function start() {
    setError(''); setStage('starting');
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fail('This browser can’t open the camera here. Use Chrome or Safari on your phone, on the secure (https) site.');
    let challenge, stream, faceapi;
    try {
      // Ask for the camera first so the permission prompt appears right after the tap, while the model and challenge load in parallel.
      const cam = navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 960 } } });
      [challenge, stream, faceapi] = await Promise.all([api('/api/host/kyc/challenge', { method: 'POST', body: {} }), cam, loadEngine()]);
    } catch (e) {
      return fail(e && e.status ? e.message : /fetch|load|import|network/i.test(String(e && e.message)) ? 'The face check couldn’t load. Check your connection and try again.' : cameraError(e));
    }
    run.current = { alive: true, stream };
    setSteps(challenge.steps);
    setUi({ phase: 'center', message: 'Centre your face in the oval', hint: '', tone: 'idle', done: 0, action: null, hold: 0 });
    setStage('running');
    // wait for the <video> to exist, then start the detection loop
    requestAnimationFrame(() => loop(challenge, stream, faceapi));
  }

  async function loop(challenge, stream, faceapi) {
    const v = video.current; if (!v) return;
    v.srcObject = stream; v.muted = true; v.playsInline = true;
    try { await v.play(); } catch { return fail('The camera preview couldn’t start. Try again.'); }
    const box = view.current.getBoundingClientRect();
    const session = new LivenessSession(challenge.steps, { aspect: box.width / box.height });
    const frames = []; let pending = null, last = '', t0 = null;
    const me = run.current;
    while (me.alive) {
      await new Promise(r => requestAnimationFrame(r));
      if (!me.alive) return;
      if (v.readyState < 2 || !v.videoWidth) continue;
      let frame;
      try { frame = await detectFrame(faceapi, v, performance.now()); } catch { return fail('The face check stopped working. Close other tabs and try again.'); }
      if (!me.alive) return;
      t0 ??= frame.t;
      if (frame.t - t0 > MAX_SESSION_MS) return fail('That took too long. Let’s start over.');
      const r = session.update(frame);
      if (r.shot) pending = grabFrame(v, 320, 0.7);
      if (r.stepDone) {
        const d = session.done[session.done.length - 1];
        frames.push({ id: d.id, ms: d.ms, frame: d.id === 'blink' && pending ? pending : grabFrame(v, 320, 0.7) });
        pending = null; setFlash(n => n + 1);
      }
      if (r.selfie) {
        const selfie = grabFrame(v, 720, 0.9);
        setResult({ selfie, challengeId: challenge.challengeId, steps: frames });
        stopCamera(); setStage('review'); return;
      }
      const next = { phase: session.phase, message: session.message, hint: session.hint, tone: session.tone, done: session.done.length, action: session.phase === 'action' ? challenge.steps[session.i] : null, hold: Math.round(session.hold * 20) / 20 };
      const sig = JSON.stringify(next);
      if (sig !== last) { last = sig; setUi(next); }
    }
  }

  const close = () => { stopCamera(); onClose(); };

  /* ---------------- screens ---------------- */
  if (stage === 'intro' || stage === 'starting' || stage === 'error' || stage === 'review') {
    return (
      <div className="cam" role="dialog" aria-modal="true" aria-label="Selfie check">
        <div className="camtop"><button type="button" aria-label="Close" onClick={close}><Icon name="close" /></button><span>Selfie check</span><span style={{ width: 42 }} /></div>
        {stage === 'intro' ? (
          <div className="center">
            <span className="cue" style={{ width: 72, height: 72 }}><Icon name="camera" style={{ width: 34, height: 34 }} /></span>
            <h2 style={{ color: '#fff', fontSize: '1.6rem' }}>Let’s check it’s really you</h2>
            <p style={{ color: '#c9c9c4', margin: 0, maxWidth: 340 }}>We’ll ask you to do three quick moves, like turning your head or blinking. It takes about 20 seconds.</p>
            <ul style={{ color: '#c9c9c4', textAlign: 'left', margin: 0, padding: '0 0 0 18px', fontSize: '.92rem', display: 'grid', gap: 4, maxWidth: 340 }}>
              <li>Find good light, facing a window or lamp</li><li>Take off sunglasses and caps</li><li>Hold the phone at eye level, with only you in the picture</li>
            </ul>
            <div className="row2"><button className="btn big" type="button" onClick={start}>Start camera</button></div>
            <p style={{ color: '#8d8d89', fontSize: '.8rem', margin: 0, maxWidth: 320 }}>The photos are used only to verify your identity and are seen only by our review team.</p>
          </div>
        ) : stage === 'starting' ? (
          <div className="center"><div className="spin" /><p style={{ margin: 0 }}>Starting the camera…</p><p style={{ color: '#8d8d89', fontSize: '.85rem', margin: 0 }}>If your browser asks, choose “Allow”.</p></div>
        ) : stage === 'error' ? (
          <div className="center"><h2 style={{ color: '#fff' }}>We couldn’t finish</h2><p style={{ margin: 0, maxWidth: 340, color: '#e6e6e2' }}>{error}</p><div className="row2"><button className="btn" type="button" onClick={start}>Try again</button><button className="btn ghost" type="button" onClick={close}>Cancel</button></div></div>
        ) : (
          <div className="center">
            <img className="preview" src={result.selfie} alt="Your selfie" />
            <h2 style={{ color: '#fff' }}>Looking good</h2>
            <p style={{ margin: 0, color: '#c9c9c4' }}>Is your whole face clear and well lit?</p>
            <div className="row2">
              <button className="btn big" type="button" onClick={() => onDone({ selfie: result.selfie, liveness: { challengeId: result.challengeId, steps: result.steps }, issuedAt: Date.now() })}>Use this photo</button>
              <button className="btn ghost big" type="button" onClick={() => { setResult(null); setStage('intro'); }}>Retake</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const act = ui.action ? ACTIONS[ui.action] : null, cue = ui.action ? CUE[ui.action] : null;
  return (
    <div className="cam" role="dialog" aria-modal="true" aria-label="Selfie check">
      <div className="camtop"><button type="button" aria-label="Cancel selfie check" onClick={close}><Icon name="close" /></button><span>{ui.phase === 'selfie' ? 'Last step' : ui.phase === 'center' ? 'Get ready' : `Move ${Math.min(ui.done + 1, steps.length)} of ${steps.length}`}</span><span style={{ width: 42 }} /></div>
      <div className="stage">
        <div className="view" ref={view}>
          <video ref={video} playsInline muted aria-label="Your camera" />
          <div className={`ring ${ui.tone === 'good' ? 'good' : ui.tone === 'warn' ? 'warn' : ''}`} />
          {flash ? <div className="okflash" key={flash}><span><Icon name="check" style={{ width: 44, height: 44, strokeWidth: 3 }} /></span></div> : null}
        </div>
      </div>
      <div className="panel2">
        <div className="steps" aria-hidden="true">{steps.map((s, i) => <i key={i} className={i < ui.done ? 'done' : i === ui.done && ui.phase !== 'selfie' ? 'cur' : ui.phase === 'selfie' ? 'done' : ''} />)}</div>
        {cue && ui.phase === 'action' ? <span className={`cue ${cue[1]}`} aria-hidden="true"><Icon name={cue[0]} /></span> : null}
        <div className="msg" role="status" aria-live="polite">{ui.phase === 'action' && act ? act.text : ui.message}</div>
        <p className={`hint ${ui.tone === 'warn' ? 'warn' : ''}`}>{ui.hint}</p>
        {ui.phase === 'selfie' ? <div className="holdbar" aria-hidden="true"><i style={{ width: `${ui.hold * 100}%` }} /></div> : null}
      </div>
    </div>
  );
}
