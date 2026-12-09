// Tests the selfie check's decision logic with a synthetic face (no camera, no model): a parametric 68-point face whose
// eyes, mouth and head turn we control frame by frame, the way a person (or a photo held up to the camera) would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LivenessSession } from '../src/lib/liveness.js';
import { faceMetrics } from '../src/lib/faceMetrics.js';

// ---- synthetic face -------------------------------------------------------------------------------------------
// Orthographic head model. Units are arbitrary; angle > 0 means the person turned to THEIR left (nose drifts to image-right).
function face({ eyes = 1, mouth = 0.1, yawDeg = 0, rollDeg = 0, cx = 240, cy = 320, scale = 1.6, noise = 0, rnd = Math.random } = {}) {
  const th = (yawDeg * Math.PI) / 180, ro = (rollDeg * Math.PI) / 180;
  const P = []; // [x, y, z]
  const set = (i, x, y, z = 8) => { P[i] = [x, y, z]; };
  for (let i = 0; i <= 16; i++) { const a = (i / 16) * Math.PI; set(i, -80 * Math.cos(a), 10 + 75 * Math.sin(a) * 0.9 + (i === 8 ? 0 : 0), -10 + 18 * Math.sin(a)); }
  for (let i = 17; i <= 26; i++) set(i, -50 + (i - 17) * 11, -22, 14);
  set(27, 0, -12, 25); set(28, 0, 4, 32); set(29, 0, 18, 38); set(30, 0, 34, 46);
  [-14, -7, 0, 7, 14].forEach((x, k) => set(31 + k, x, 40, 36));
  const o = eyes;
  [[36, -45, 0], [37, -37, -5 * o], [38, -25, -5 * o], [39, -15, 0], [40, -25, 5 * o], [41, -37, 5 * o],
   [42, 15, 0], [43, 25, -5 * o], [44, 37, -5 * o], [45, 45, 0], [46, 37, 5 * o], [47, 25, 5 * o]].forEach(([i, x, y]) => set(i, x, y, 14));
  for (let i = 48; i <= 59; i++) { const a = ((i - 48) / 12) * 2 * Math.PI; set(i, 20 * Math.cos(a), 60 + 8 * Math.sin(a), 30); }
  const m = mouth;
  [[60, -15, 60], [61, -8, 60 - 9 * m], [62, 0, 60 - 11 * m], [63, 8, 60 - 9 * m], [64, 15, 60], [65, 8, 60 + 9 * m], [66, 0, 60 + 11 * m], [67, -8, 60 + 9 * m]].forEach(([i, x, y]) => set(i, x, y, 30));
  const pts = P.map(([x, y, z]) => {
    let X = x * Math.cos(th) + z * Math.sin(th), Y = y;
    [X, Y] = [X * Math.cos(ro) - Y * Math.sin(ro), X * Math.sin(ro) + Y * Math.cos(ro)];
    return { x: cx + (X + (rnd() - 0.5) * noise) * scale, y: cy + (Y - 35 + (rnd() - 0.5) * noise) * scale };
  });
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const box = { x: Math.min(...xs), y: Math.min(...ys) - 40 * scale, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) + 40 * scale };
  return { faces: 1, box, points: pts, video: { w: 480, h: 640 } };
}
const rng = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647; // deterministic noise

// A "person": a function of time (seconds) -> face parameters. Frames come at ~12 fps like a modest phone.
function run(steps, person, { seconds = 60, fps = 12, session = new LivenessSession(steps) } = {}) {
  const log = { shots: 0, selfie: null, done: [], messages: new Set(), hints: new Set() };
  for (let k = 0; k < seconds * fps; k++) {
    const t = (k / fps) * 1000, s = k / fps;
    const p = person(s, session);
    const frame = p === null ? { t, faces: 0 } : p.faces === 2 ? { ...face(), t, faces: 2 } : { ...face(p), t };
    const r = session.update(frame);
    if (r.shot) log.shots++;
    if (r.stepDone) log.done.push(t);
    if (r.selfie) { log.selfie = t; break; }
    log.messages.add(session.message); if (session.hint) log.hints.add(session.hint);
  }
  log.session = session; return log;
}

// An honest person who does what the screen asks: after a short reaction time each action takes ~1 s, then back to neutral.
function honest(steps, { reaction = 0.6 } = {}) {
  const started = {};
  return (s, session) => {
    if (session.phase !== 'action') return {};
    const id = steps[session.i], t0 = (started[session.i] ??= s), dt = s - t0 - reaction;
    if (dt < 0) return {};
    const w = Math.min(1, dt / 0.35); // ramp into the pose
    if (id === 'turn_left') return { yawDeg: 24 * w };
    if (id === 'turn_right') return { yawDeg: -24 * w };
    if (id === 'open_mouth') return { mouth: 0.1 + 0.9 * w };
    return { eyes: dt % 0.9 < 0.25 ? 0.15 : 1 }; // blink: eyes shut for 0.25 s out of every 0.9 s
  };
}

const ORDERS = [['turn_left', 'blink', 'open_mouth'], ['open_mouth', 'turn_right', 'turn_left'], ['blink', 'turn_right', 'open_mouth'], ['turn_right', 'open_mouth', 'blink']];

test('synthetic face: metrics have the right signs and sizes', () => {
  const m0 = faceMetrics(face().points), mL = faceMetrics(face({ yawDeg: 25 }).points), mR = faceMetrics(face({ yawDeg: -25 }).points);
  assert.ok(Math.abs(m0.yaw) < 0.02, 'frontal face has ~0 yaw: ' + m0.yaw);
  assert.ok(mL.yaw > 0.15, 'turning to your left is positive: ' + mL.yaw); assert.ok(mR.yaw < -0.15, 'to your right is negative: ' + mR.yaw);
  assert.ok(m0.eyes > 0.28 && m0.eyes < 0.4, 'open eyes ' + m0.eyes); assert.ok(faceMetrics(face({ eyes: 0.15 }).points).eyes < 0.2);
  assert.ok(m0.mouth < 0.1 && faceMetrics(face({ mouth: 1 }).points).mouth > 0.5, 'mouth ' + m0.mouth);
  assert.ok(Math.abs(faceMetrics(face({ rollDeg: 15 }).points).yaw) < 0.04, 'a tilted head is not a turned head');
});

for (const steps of ORDERS) {
  test(`an honest person passes ${steps.join(' → ')}, with timing the server will accept`, () => {
    const log = run(steps, honest(steps));
    assert.equal(log.done.length, 3, 'all three actions recognised: ' + JSON.stringify(log.done));
    assert.deepEqual(log.session.done.map(d => d.id), steps);
    assert.ok(log.selfie, 'selfie was taken');
    assert.equal(log.shots, 3, 'one evidence photo per action');
    const ms = log.session.done.map(d => d.ms);
    assert.ok(ms[0] >= 1200, 'first action at ' + ms[0]);
    for (let i = 1; i < 3; i++) assert.ok(ms[i] - ms[i - 1] >= 500, `gap ${i} ${ms[i] - ms[i - 1]}`);
    assert.ok(log.selfie > ms[2], 'selfie comes after the last action');
  });
}

test('a still face (a held-up photo) never passes, even with sensor noise', () => {
  const steps = ['turn_left', 'blink', 'open_mouth'], rnd = rng(7);
  const log = run(steps, () => ({ noise: 1.5, rnd }), { seconds: 120 });
  assert.equal(log.done.length, 0); assert.equal(log.selfie, null);
});

test('a photo being waved around by hand (head-sized jitter, no real turns) does not pass', () => {
  const steps = ['turn_right', 'blink', 'open_mouth'], rnd = rng(11);
  const log = run(steps, s => ({ yawDeg: 3 * Math.sin(s * 5), rollDeg: 4 * Math.sin(s * 3), cx: 240 + 8 * Math.sin(s * 4), noise: 2, rnd }), { seconds: 120 });
  assert.equal(log.done.length, 0);
});

test('turning the wrong way does not count, turning the right way does', () => {
  const steps = ['turn_left', 'blink', 'open_mouth'];
  const wrong = run(steps, (s, ses) => (ses.phase === 'action' ? { yawDeg: -28 } : {}), { seconds: 30 });
  assert.equal(wrong.done.length, 0, 'asked for left, did right');
  const right = run(steps, (s, ses) => (ses.phase === 'action' ? { yawDeg: 28 } : {}), { seconds: 5 });
  assert.equal(right.done.length, 1); assert.equal(right.session.done[0].id, 'turn_left');
});

test('one blink is not enough, two are', () => {
  const steps = ['blink', 'open_mouth', 'turn_left'];
  const once = () => { let t0 = null; return (s, ses) => { if (ses.phase !== 'action') return {}; t0 ??= s; const d = s - t0 - 0.5; return { eyes: d > 0 && d < 0.25 ? 0.1 : 1 }; }; };
  assert.equal(run(steps, once(), { seconds: 15 }).done.length, 0);
  const twice = () => { let t0 = null; return (s, ses) => { if (ses.phase !== 'action') return {}; t0 ??= s; const d = (s - t0 - 0.5) % 1.2; return { eyes: s - t0 > 0.5 && d > 0 && d < 0.3 ? 0.1 : 1 }; }; };
  const l = run(steps, twice(), { seconds: 15 });
  assert.ok(l.done.length >= 1 && l.session.done[0].id === 'blink');
});

test('squinting a little or talking does not trigger blink / open mouth', () => {
  const rnd = rng(3);
  const blink = run(['blink', 'turn_left', 'turn_right'], () => ({ eyes: 0.85 + 0.1 * Math.sin(Date.now()), noise: 1.5, rnd }), { seconds: 60 });
  assert.equal(blink.done.length, 0);
  const mouth = run(['open_mouth', 'turn_left', 'turn_right'], s => ({ mouth: 0.1 + 0.12 * Math.abs(Math.sin(s * 4)), noise: 1.5, rnd }), { seconds: 60 });
  assert.equal(mouth.done.length, 0);
});

test('guidance: too far, too close, off-centre, nobody there, two people', () => {
  const hint = (p, secs = 3) => { const l = run(['blink', 'turn_left', 'turn_right'], () => p, { seconds: secs }); return [...l.hints].join(' | '); };
  assert.match(hint({ scale: 0.7 }), /Move closer/);
  assert.match(hint({ scale: 3.2 }), /Move back/);
  assert.match(hint({ cx: 400 }), /middle/);
  assert.match(hint(null), /can’t see your face/);
  assert.match(hint({ faces: 2 }), /Only one person/);
  assert.match(hint({ rollDeg: 30 }), /level|straight/);
});

test('losing the face mid-way resets the "hold still" count but not finished actions', () => {
  const steps = ['turn_left', 'blink', 'open_mouth'], base = honest(steps);
  let s0 = null;
  const log = run(steps, (s, ses) => { if (ses.done.length === 1) { s0 ??= s; if (s - s0 < 2) return null; } return base(s, ses); }, { seconds: 90 });
  assert.equal(log.session.done.length, 3); assert.ok(log.selfie);
});

test('the selfie is only taken with eyes open and the face straight', () => {
  const steps = ['turn_left', 'blink', 'open_mouth'], base = honest(steps);
  const log = run(steps, (s, ses) => (ses.phase === 'selfie' ? { eyes: 0.15 } : base(s, ses)), { seconds: 40 });
  assert.equal(log.selfie, null, 'eyes shut: no photo');
  const turned = run(steps, (s, ses) => (ses.phase === 'selfie' ? { yawDeg: 20 } : base(s, ses)), { seconds: 40 });
  assert.equal(turned.selfie, null, 'turned away: no photo');
});
