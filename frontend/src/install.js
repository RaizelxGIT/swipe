// "Install the app" support: captures the browser's install prompt and shows our own banner at a good moment.
import { useEffect, useSyncExternalStore } from 'react';
import { store } from './lib/storage.js';

let installEvent = null;
let bannerOpen = false;
let timer = null;
const subs = new Set();
const notify = () => { snapshot = { canInstall: canInstallNow(), bannerOpen }; subs.forEach(f => f()); };
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const dismissed = () => Date.now() - store.get('swipe_install_dismissed', 0) < 14 * 86400000;
// "Installed" means: we are running as the installed app right now (a standalone window). An old version remembered a permanent
// "installed" flag when the browser said an install had finished; if that install never completed (or was later removed) the page kept
// claiming Swipe was installed. Nothing is remembered any more, and the old flag is deleted.
try { localStorage.removeItem('swipe_installed'); } catch { /* storage blocked */ }
let justInstalled = false; // only for this visit: the browser said the install finished a moment ago
const installed = () => justInstalled;
export const isInstalled = () => isStandalone() || justInstalled;
export const canInstallNow = () => !isStandalone() && !justInstalled && !!installEvent;
const canPrompt = () => !isStandalone() && !justInstalled && !dismissed() && (!!installEvent || isIos());
let snapshot = { canInstall: false, bannerOpen: false };

export function scheduleInstallPrompt(delay) {
  if (!canPrompt() || bannerOpen) return;
  clearTimeout(timer); timer = setTimeout(() => showInstall(false), delay);
}
export function showInstall(force) {
  if (bannerOpen || isStandalone()) return;
  if (!force && !canPrompt()) return;
  if (!installEvent && !isIos()) return;
  bannerOpen = true; notify();
}
export function hideInstall() { clearTimeout(timer); bannerOpen = false; notify(); }
export function dismissInstall() { store.set('swipe_install_dismissed', Date.now()); hideInstall(); }
export async function acceptInstall() {
  const ev = installEvent; hideInstall();
  if (!ev) return;
  installEvent = null; notify();
  try { ev.prompt(); const r = await ev.userChoice; if (r.outcome !== 'accepted') store.set('swipe_install_dismissed', Date.now()); } catch { /* user closed it */ }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; notify(); scheduleInstallPrompt(7000); });
  window.addEventListener('appinstalled', () => { installEvent = null; justInstalled = true; hideInstall(); });
}

// For an install that got stuck (for example the connection dropped half way): forget everything the page stored for the install,
// remove its service worker and caches, and reload so the browser offers a fresh install.
export async function resetInstall() {
  try { store.set('swipe_install_dismissed', 0); localStorage.removeItem('swipe_installed'); } catch { /* ignore */ }
  try { const regs = await navigator.serviceWorker.getRegistrations(); await Promise.all(regs.map(r => r.unregister())); } catch { /* ignore */ }
  try { const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k))); } catch { /* ignore */ }
  location.reload();
}

const subscribe = f => { subs.add(f); return () => subs.delete(f); };
export function useInstall() {
  const s = useSyncExternalStore(subscribe, () => snapshot);
  useEffect(() => { if (isIos()) scheduleInstallPrompt(9000); }, []);
  return { ...s, ios: !installEvent && isIos(), installed: isInstalled() };
}
