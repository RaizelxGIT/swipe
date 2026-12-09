// Turns the 68 face landmarks (face-api "68 point" layout) into the few numbers the selfie check needs.
// Landmarks are in the camera's own (un-mirrored) pixel space, so "positive yaw" = the person turned to THEIR left
// (their left side is on the right of the raw camera image). The on-screen preview is mirrored, so it feels natural.
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function faceMetrics(pts) {
  if (!pts || pts.length < 68) return null;
  // Undo head tilt first, so a rolled head doesn't look like a turned one.
  const a = pts[36], b = pts[45];
  const roll = Math.atan2(b.y - a.y, b.x - a.x);
  const c = mid(a, b), cos = Math.cos(-roll), sin = Math.sin(-roll);
  const p = pts.map(q => ({ x: c.x + (q.x - c.x) * cos - (q.y - c.y) * sin, y: c.y + (q.x - c.x) * sin + (q.y - c.y) * cos }));

  const ear = (i1, i2, i3, i4, i5, i6) => (dist(p[i2], p[i6]) + dist(p[i3], p[i5])) / (2 * dist(p[i1], p[i4]));
  const eyes = (ear(36, 37, 38, 39, 40, 41) + ear(42, 43, 44, 45, 46, 47)) / 2;          // eye openness (drops towards 0 in a blink)
  const mouth = ((dist(p[61], p[67]) + dist(p[62], p[66]) + dist(p[63], p[65])) / 3) / dist(p[60], p[64]); // inner-lip opening

  const ocular = Math.abs(p[45].x - p[36].x) || 1;
  const yawNose = (p[30].x - (p[36].x + p[45].x) / 2) / ocular;                          // nose tip drifts off the eye midline
  const dl = dist(p[30], p[0]), dr = dist(p[30], p[16]);
  const yawJaw = (dl - dr) / (dl + dr);                                                   // nose gets closer to the near jaw edge
  const yaw = (yawNose + yawJaw * 0.6) / 1.6;
  return { eyes, mouth, yaw, yawNose, yawJaw, rollDeg: (roll * 180) / Math.PI };
}

// Where is the face in the visible camera area? box = { x, y, width, height } in video pixels,
// view = the part of the video the screen shows (object-fit: cover), in the same pixels.
export function framing(box, video, aspect) {
  const visW = Math.min(video.w, video.h * aspect), visH = visW / aspect;
  const offX = (video.w - visW) / 2, offY = (video.h - visH) / 2;
  const cx = (box.x + box.width / 2 - offX) / visW, cy = (box.y + box.height / 2 - offY) / visH;
  return { cx, cy, size: box.width / visW };
}
