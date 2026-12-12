// Draws a ticket as a picture: event name, date, place, who it is for, the QR code and the ticket code.
// The saved file is meant to be shown at the door or shared, so it carries everything, not only the QR code.
import { fmtDate } from './format.js';

const W = 1080;
const INK = '#0a0a0a', ACC = '#2447f5', MUT = '#686865', LINE = '#d9d9d4';
const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

const loadImage = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('The QR code could not be loaded.')); i.src = src; });

function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
// Breaks text into lines that fit `max` pixels; anything beyond `maxLines` ends in an ellipsis.
function wrap(c, text, max, maxLines) {
  const words = String(text).split(/\s+/).filter(Boolean), lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (c.measureText(t).width <= max || !line) line = t; else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) { lines.length = maxLines; let l = lines[maxLines - 1]; while (l.length > 1 && c.measureText(l + '…').width > max) l = l.slice(0, -1); lines[maxLines - 1] = l.trimEnd() + '…'; }
  return lines;
}

export async function renderTicketImage({ qr, event, ticket }) {
  const qrImg = qr ? await loadImage(qr) : null;
  const c0 = document.createElement('canvas').getContext('2d');
  // measure first so the card is exactly as tall as it needs to be
  const PAD = 84, INNER = W - 2 * 60 - 2 * PAD;
  c0.font = `800 66px ${SANS}`;
  const titleLines = wrap(c0, event ? event.title : 'Event ticket', INNER, 3);
  c0.font = `600 38px ${SANS}`;
  const where = event ? [event.venue, event.city].filter(Boolean).join(', ') : '';
  const whereLines = wrap(c0, where, INNER - 70, 2);
  const detailH = 70 + (whereLines.length || 1) * 48 + 36;
  const headH = 150 + titleLines.length * 78 + 40 + detailH;
  const qrSize = 560, bodyH = 70 + qrSize + 40 + 76 + 110;
  const cardH = headH + bodyH;
  const H = cardH + 2 * 60 + 70;

  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const g = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#2447f5'); g.addColorStop(1, '#0a0a0a');
  c.fillStyle = g; c.fillRect(0, 0, W, H);

  // the card
  const X = 60, Y = 60, CW = W - 120;
  c.save(); c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = 50; c.shadowOffsetY = 20;
  c.fillStyle = '#fff'; roundRect(c, X, Y, CW, cardH, 56); c.fill(); c.restore();

  // header
  let y = Y + 100;
  c.fillStyle = ACC; c.font = `800 40px ${SANS}`; c.textBaseline = 'alphabetic'; c.fillText('SWIPE', X + PAD, y);
  const state = ticket.status === 'valid' ? 'VALID' : String(ticket.status || '').toUpperCase();
  c.font = `700 28px ${SANS}`; const tw = c.measureText(state).width + 44;
  c.fillStyle = ticket.status === 'valid' ? '#e3f6ea' : '#f5f5f3'; roundRect(c, X + CW - PAD - tw, y - 40, tw, 56, 28); c.fill();
  c.fillStyle = ticket.status === 'valid' ? '#13722f' : MUT; c.fillText(state, X + CW - PAD - tw + 22, y - 2);
  y += 100;
  c.fillStyle = INK; c.font = `800 66px ${SANS}`;
  for (const l of titleLines) { c.fillText(l, X + PAD, y); y += 78; }
  y += 6;
  if (event) {
    c.font = `600 38px ${SANS}`; c.fillStyle = INK;
    c.fillText(fmtDate(event.startsAt), X + PAD, y + 10); y += 58;
    c.fillStyle = MUT;
    for (const l of whereLines) { c.fillText(l, X + PAD, y + 10); y += 48; }
  }
  y = Y + headH;

  // tear line with notches
  c.save(); c.setLineDash([14, 12]); c.strokeStyle = LINE; c.lineWidth = 3; c.beginPath(); c.moveTo(X + 50, y); c.lineTo(X + CW - 50, y); c.stroke(); c.restore();
  c.fillStyle = '#1b2f9c';
  c.beginPath(); c.arc(X, y, 34, 0, Math.PI * 2); c.fill(); c.beginPath(); c.arc(X + CW, y, 34, 0, Math.PI * 2); c.fill();

  // QR + code + holder
  y += 70;
  if (qrImg) {
    c.fillStyle = '#fff'; roundRect(c, X + (CW - qrSize) / 2 - 20, y - 20, qrSize + 40, qrSize + 40, 28); c.fill();
    c.strokeStyle = LINE; c.lineWidth = 3; c.stroke();
    c.imageSmoothingEnabled = false; c.drawImage(qrImg, X + (CW - qrSize) / 2, y, qrSize, qrSize);
  }
  y += qrSize + 40 + 56;
  c.textAlign = 'center'; c.fillStyle = INK; c.font = `700 40px ${MONO}`; c.fillText(ticket.code, X + CW / 2, y);
  y += 62; c.font = `600 36px ${SANS}`; c.fillStyle = INK;
  const who = [ticket.tierName, ticket.name].filter(Boolean).join(' · ');
  c.fillText(who.length > 44 ? who.slice(0, 43) + '…' : who, X + CW / 2, y);
  y += 56; c.font = `500 30px ${SANS}`; c.fillStyle = MUT; c.fillText('Show this at the entrance', X + CW / 2, y);

  c.textAlign = 'center'; c.fillStyle = 'rgba(255,255,255,.75)'; c.font = `500 28px ${SANS}`; c.fillText('swipe · tickets that stay in your pocket', W / 2, H - 52);
  return new Promise((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error('Could not create the image.'))), 'image/png'));
}

// Saves the picture: on phones that can share files this opens the share sheet (Save Image, Photos, WhatsApp ...),
// everywhere else it downloads a PNG.
export async function saveTicketImage(args) {
  const blob = await renderTicketImage(args);
  const name = `${args.ticket.code}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file], title: args.event ? args.event.title : 'Swipe ticket' }); return 'shared'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return 'downloaded';
}
