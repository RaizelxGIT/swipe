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
const installed = () => store.get('swipe_installed', false);
export const isInstalled = () => isStandalone() || installed();
export const canInstallNow = () => !isStandalone() && !installed() && !!installEvent;
const canPrompt = () => !isStandalone() && !installed() && !dismissed() && (!!installEvent || isIos());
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
  window.addEventListener('appinstalled', () => { installEvent = null; store.set('swipe_installed', true); hideInstall(); });
}

const subscribe = f => { subs.add(f); return () => subs.delete(f); };
export function useInstall() {
  const s = useSyncExternalStore(subscribe, () => snapshot);
  useEffect(() => { if (isIos()) scheduleInstallPrompt(9000); }, []);
  return { ...s, ios: !installEvent && isIos(), installed: isInstalled() };
}
