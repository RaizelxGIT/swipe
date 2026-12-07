// Strict input helpers. Every value from a request body or query goes through one of these.
const { HttpError } = require('./errors');
const { LAGOS_OFFSET } = require('./constants');

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;

function str(v, { min = 0, max = 200, name = 'Field', required = true, multiline = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${name} is required`);
    return '';
  }
  if (typeof v !== 'string') throw new HttpError(400, `${name} is invalid`);
  let s = v.normalize('NFC').replace(CONTROL, '');
  s = multiline ? s.replace(/\r\n?/g, '\n') : s.replace(/\s+/g, ' ');
  s = s.trim();
  if (!s && required) throw new HttpError(400, `${name} is required`);
  if (s && s.length < min) throw new HttpError(400, `${name} must be at least ${min} characters`);
  if (s.length > max) throw new HttpError(400, `${name} must be at most ${max} characters`);
  return s;
}

function email(v) {
  const s = str(v, { max: 254, name: 'Email' }).toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/.test(s)) throw new HttpError(400, 'Enter a valid email address');
  return s;
}

function int(v, { min = 0, max = 1e9, name = 'Number' } = {}) {
  let n = v;
  if (typeof v === 'string' && /^-?\d{1,12}$/.test(v.trim())) n = Number(v);
  if (typeof n !== 'number' || !Number.isInteger(n)) throw new HttpError(400, `${name} must be a whole number`);
  if (n < min || n > max) throw new HttpError(400, `${name} must be between ${min} and ${max}`);
  return n;
}

function oneOf(v, allowed, name = 'Value') {
  const ok = typeof v === 'string' && (allowed instanceof Set ? allowed.has(v) : allowed.includes(v));
  if (!ok) throw new HttpError(400, `${name} is invalid`);
  return v;
}

// "2026-12-05T19:00" is Lagos time; full ISO strings with an offset are honoured as given.
function when(v, name = 'Date') {
  const s = str(v, { max: 40, name });
  let d;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) d = new Date(`${s}:00${LAGOS_OFFSET}`);
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) d = new Date(s);
  else throw new HttpError(400, `${name} is invalid`);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000 || d.getUTCFullYear() > 2100) throw new HttpError(400, `${name} is invalid`);
  return d;
}

function dayBound(v, end, name = 'Date') {
  const s = str(v, { max: 10, name });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400, `${name} is invalid`);
  const d = new Date(`${s}T${end ? '23:59:59.999' : '00:00:00.000'}${LAGOS_OFFSET}`);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `${name} is invalid`);
  return d;
}

const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const idLike = (v, name = 'Not found') => {
  if (typeof v !== 'string' || !/^[a-f0-9]{8,40}$/.test(v)) throw new HttpError(404, name);
  return v;
};

module.exports = { str, email, int, oneOf, when, dayBound, escapeRegex, idLike };
