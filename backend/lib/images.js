const { HttpError } = require('./errors');
const MAX_BYTES = 1.5 * 1024 * 1024;

// Accepts a data URL, checks the real file signature (never trusts the declared type), returns { mime, buf }.
function parseImageDataUrl(v, { maxBytes = MAX_BYTES } = {}) {
  if (typeof v !== 'string') throw new HttpError(400, 'Upload a JPG, PNG or WebP image');
  if (v.length > maxBytes * 1.4 + 100) throw new HttpError(413, 'Image is too large');
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(v);
  if (!m) throw new HttpError(400, 'Upload a JPG, PNG or WebP image');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 100) throw new HttpError(400, 'That image looks empty');
  if (buf.length > maxBytes) throw new HttpError(413, 'Image is too large');
  let mime = null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) mime = 'image/jpeg';
  else if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) mime = 'image/png';
  else if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') mime = 'image/webp';
  if (!mime || mime !== m[1]) throw new HttpError(400, 'That file is not a valid JPG, PNG or WebP image');
  return { mime, buf };
}
module.exports = { parseImageDataUrl, MAX_BYTES };
