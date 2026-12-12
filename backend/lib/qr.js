let QR = null;
try { QR = require('qrcode'); } catch { /* optional: the ticket page falls back to showing the code */ }
module.exports = {
  qrDataUrl: async text => (QR ? QR.toDataURL(text, { margin: 1, width: 440, errorCorrectionLevel: 'M' }) : null),
  // PNG bytes, for emailing the QR code as an inline image
  qrPng: async text => (QR ? QR.toBuffer(text, { margin: 1, width: 360, errorCorrectionLevel: 'M', type: 'png' }) : null)
};
