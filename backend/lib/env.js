// Tiny .env loader (no dependency). Real environment variables always win.
const fs = require('fs'), path = require('path');
function loadEnv(file = path.join(__dirname, '..', '.env')) {
  let txt;
  try { txt = fs.readFileSync(file, 'utf8'); } catch { return; }
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    if (!(k in process.env)) process.env[k] = v;
  }
}
module.exports = { loadEnv };
