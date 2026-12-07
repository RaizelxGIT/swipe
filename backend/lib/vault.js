// AES-256-GCM for sensitive fields (ID numbers, bank account numbers). Key comes from DATA_KEY (32 bytes, hex or base64).
const crypto = require('crypto');

function parseKey(s) {
  if (!s) return null;
  const buf = /^[a-f0-9]{64}$/i.test(s) ? Buffer.from(s, 'hex') : Buffer.from(s, 'base64');
  return buf.length === 32 ? buf : null;
}
function createVault(keyString) {
  const key = parseKey(keyString);
  return {
    enabled: !!key,
    encrypt(plain) {
      if (!key) throw new Error('DATA_KEY is not configured');
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
      return 'v1:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url');
    },
    decrypt(blob) {
      if (!key) throw new Error('DATA_KEY is not configured');
      if (typeof blob !== 'string' || !blob.startsWith('v1:')) throw new Error('Bad ciphertext');
      const raw = Buffer.from(blob.slice(3), 'base64url');
      const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
    }
  };
}
const generateKey = () => crypto.randomBytes(32).toString('hex');
module.exports = { createVault, generateKey };
