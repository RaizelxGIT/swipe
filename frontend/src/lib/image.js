// Shrinks a photo in the browser before upload (max 1400px, JPEG) so uploads stay fast and under the server's limit.
export async function prepImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPG, PNG or WebP image');
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('That image could not be read'); }
  const scale = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  let q = 0.85, url;
  do { url = c.toDataURL('image/jpeg', q); q -= 0.1; } while (url.length > 1.9e6 && q > 0.3);
  if (url.length > 1.9e6) throw new Error('That image is too large. Try a smaller one.');
  return url;
}
export const loadScript = src => new Promise((res, rej) => {
  if (document.querySelector(`script[src="${src}"]`)) return res();
  const s = document.createElement('script');
  s.src = src; s.async = true; s.onload = res; s.onerror = () => { s.remove(); rej(new Error('Could not load ' + new URL(src).hostname)); };
  document.head.appendChild(s);
});
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ }
  t.remove(); return ok;
}
