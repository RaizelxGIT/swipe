// The selfie check: centre your face, do the 3 actions the server picked (in that order), hold still, then we take the photo.
// LivenessSession is plain logic (no camera, no DOM) so it can be tested with synthetic frames: feed it one frame per
// detection and it tells the screen what to say and when to grab a photo. The face-api engine is loaded lazily.
import { faceMetrics, framing } from './faceMetrics.js';

// How each action is recognised. All numbers are relative to the person's own "neutral" face, measured just before the action.
export const ACTIONS = {
  turn_left: { text: 'Turn your head to the left', hint: 'Turn slowly until your chin points over your left shoulder', icon: 'left' },
  turn_right: { text: 'Turn your head to the right', hint: 'Turn slowly until your chin points over your right shoulder', icon: 'right' },
  blink: { text: 'Blink twice', hint: 'Close both eyes for a moment, then open them', icon: 'eye' },
  open_mouth: { text: 'Open your mouth wide', hint: 'Open as if you’re saying “aah”', icon: 'mouth' }
};
const T = {
  yawTurn: 0.17,       // change in the combined yaw measure for a clear turn (about 15 degrees of head rotation)
  yawFrontal: 0.08,    // "looking straight" gate
  rollMax: 20,         // degrees of head tilt we tolerate
  eyesClosed: 0.66,    // eyes below this fraction of their neutral openness = closed
  eyesOpen: 0.86,      // and above this again = reopened
  mouthOpen: 0.22,     // inner-lip opening above neutral
  sizeMin: 0.34, sizeMax: 0.8, centreX: 0.14, centreY: 0.17, // framing: face width as a share of the screen, and how far off centre
  centreFrames: 7, centreMs: 900, neutralFrames: 5, neutralMs: 600, actionMinMs: 300, actionFrames: 3, holdFrames: 8, holdMs: 1000,
  hintAfterMs: 9000
};
const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

export class LivenessSession {
  // steps: action ids from the server. aspect: width / height of the visible camera area on screen.
  constructor(steps, { aspect = 0.75 } = {}) {
    this.steps = steps; this.aspect = aspect;
    this.t0 = null; this.reset();
  }
  reset() {
    this.phase = 'center'; this.i = 0; this.done = []; this.base = null; this.lastBase = null;
    this._enter(null);
    this.message = 'Centre your face in the oval'; this.hint = ''; this.tone = 'idle'; this.hold = 0;
  }
  _enter(t) { this.since = t; this.ok = 0; this.buf = []; this.sub = 0; this.shot = false; }
  get progress() { return this.done.length / this.steps.length; }
  get action() { return this.steps[this.i] ? ACTIONS[this.steps[this.i]] : null; }

  // Where the face is, as plain-language advice (null = fine)
  _framingAdvice(f) {
    if (f.size < T.sizeMin) return 'Move closer';
    if (f.size > T.sizeMax) return 'Move back a little';
    if (f.cx < 0.5 - T.centreX || f.cx > 0.5 + T.centreX || f.cy < 0.5 - T.centreY || f.cy > 0.5 + T.centreY) return 'Move to the middle of the oval';
    return null;
  }

  // One detection result. frame = { t (ms, any clock), faces (count), box, video: {w,h}, points } or { t, faces: 0 }.
  // Returns { shot, stepDone, selfie } flags telling the screen to grab a photo.
  update(frame) {
    const out = { shot: false, stepDone: false, selfie: false };
    if (this.t0 === null) this.t0 = frame.t;
    if (this.phase === 'done') return out;
    if (this.since === null) this.since = frame.t;
    const elapsed = frame.t - this.since;
    const lost = () => { this.ok = 0; this.buf = []; this.hold = 0; };

    if (!frame.faces) { lost(); this.tone = 'warn'; this.message = this.phase === 'action' ? this.action.text : this.message; this.hint = 'We can’t see your face. Face the camera in good light.'; return out; }
    if (frame.faces > 1) { lost(); this.tone = 'warn'; this.hint = 'Only one person should be in the picture.'; return out; }

    const m = faceMetrics(frame.points); if (!m) { lost(); return out; }
    const f = framing(frame.box, frame.video, this.aspect);
    const advice = this._framingAdvice(f);
    const straight = Math.abs(m.yaw) < T.yawFrontal && Math.abs(m.rollDeg) < T.rollMax;

    if (this.phase === 'center' || this.phase === 'neutral' || this.phase === 'selfie') {
      const needStraight = true;
      const good = !advice && (!needStraight || straight);
      if (!good) {
        lost(); this.tone = 'warn';
        this.hint = advice || (Math.abs(m.rollDeg) >= T.rollMax ? 'Keep your head level' : 'Look straight at the camera');
        this.message = this.phase === 'center' ? 'Centre your face in the oval' : this.phase === 'selfie' ? 'Look straight and hold still' : 'Look straight at the camera';
        this.since = frame.t; return out;
      }
      this.ok++; this.buf.push(m); this.tone = 'good'; this.hint = '';
      if (this.phase === 'center') {
        this.message = 'Hold still…';
        if (this.ok >= T.centreFrames && elapsed >= T.centreMs) { this.phase = 'neutral'; this._enter(frame.t); this.message = 'Look straight at the camera'; }
      } else if (this.phase === 'neutral') {
        this.message = 'Look straight at the camera';
        if (this.ok >= T.neutralFrames && elapsed >= T.neutralMs) {
          this.base = { eyes: median(this.buf.map(x => x.eyes)), mouth: median(this.buf.map(x => x.mouth)), yaw: median(this.buf.map(x => x.yaw)) };
          this.lastBase = this.base; this.phase = 'action'; this._enter(frame.t);
          this.message = this.action.text; this.hint = '';
        }
      } else { // selfie
        this.message = 'Hold still…'; this.hold = Math.min(1, Math.max(this.ok / T.holdFrames, elapsed / T.holdMs));
        const eyesOpen = !this.lastBase || m.eyes >= this.lastBase.eyes * T.eyesOpen;
        if (this.ok >= T.holdFrames && elapsed >= T.holdMs && eyesOpen) { out.selfie = true; this.phase = 'done'; this.message = 'Got it'; }
      }
      return out;
    }

    // phase === 'action'
    const b = this.base, id = this.steps[this.i];
    this.message = this.action.text; this.tone = 'good';
    this.hint = elapsed > T.hintAfterMs ? this.action.hint : '';
    if (advice && (advice === 'Move closer' || advice === 'Move back a little')) this.hint = advice; // wildly out of frame: say so
    let posed = false, finished = false;
    if (id === 'turn_left' || id === 'turn_right') {
      const turned = (m.yaw - b.yaw) * (id === 'turn_left' ? 1 : -1) > T.yawTurn;
      this.ok = turned ? this.ok + 1 : 0; posed = turned; finished = this.ok >= T.actionFrames;
    } else if (id === 'open_mouth') {
      const open = m.mouth - b.mouth > T.mouthOpen;
      this.ok = open ? this.ok + 1 : 0; posed = open; finished = this.ok >= T.actionFrames;
    } else if (id === 'blink') {
      // closed, then open again: counts as one blink; two are asked for, so two full closures are needed
      if (this.sub % 2 === 0 && m.eyes < b.eyes * T.eyesClosed) { this.sub++; posed = true; }
      else if (this.sub % 2 === 1 && m.eyes > b.eyes * T.eyesOpen) { this.sub++; }
      finished = this.sub >= 4;
      this.hint = this.hint || (this.sub >= 2 ? 'One more blink' : '');
    }
    if (posed && !this.shot) { this.shot = true; out.shot = true; }
    if (finished && elapsed >= T.actionMinMs) {
      this.done.push({ id, ms: Math.round(frame.t - this.t0) });
      out.stepDone = true; this.i++;
      if (this.i >= this.steps.length) { this.phase = 'selfie'; this._enter(frame.t); this.message = 'Look straight and hold still'; }
      else { this.phase = 'neutral'; this._enter(frame.t); this.message = 'Look straight at the camera'; }
      this.tone = 'good'; this.hint = '';
    }
    return out;
  }
}

/* ---------------- face-api engine (loaded only when the selfie check opens) ---------------- */
let enginePromise = null;
export function loadEngine() {
  if (!enginePromise) {
    enginePromise = (async () => {
      const faceapi = await import('@vladmandic/face-api');
      try { await faceapi.tf.setBackend('webgl'); } catch { /* fall back below */ }
      try { await faceapi.tf.ready(); } catch { await faceapi.tf.setBackend('cpu'); await faceapi.tf.ready(); }
      await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri('/face-models'), faceapi.nets.faceLandmark68TinyNet.loadFromUri('/face-models')]);
      return faceapi;
    })().catch(e => { enginePromise = null; throw e; });
  }
  return enginePromise;
}

// One detection on the current video frame, in the shape LivenessSession wants.
export async function detectFrame(faceapi, video, t) {
  const found = await faceapi.detectAllFaces(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 })).withFaceLandmarks(true);
  const strong = found.filter(r => r.detection.score >= 0.6);
  if (!strong.length) return { t, faces: 0 };
  if (strong.length > 1) return { t, faces: strong.length };
  const r = strong[0];
  return { t, faces: 1, box: r.detection.box, points: r.landmarks.positions, video: { w: video.videoWidth, h: video.videoHeight } };
}

// Grab the current video frame as a JPEG data URL, scaled so its longest side is `max` pixels.
export function grabFrame(video, max, quality) {
  const w = video.videoWidth, h = video.videoHeight, s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}
