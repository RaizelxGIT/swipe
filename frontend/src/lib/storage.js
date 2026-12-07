export const store = {
  get: (k, f) => { try { return JSON.parse(localStorage.getItem(k)) ?? f; } catch { return f; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } }
};
export const saveCodes = codes => store.set('swipe_tickets', [...new Set([...codes, ...store.get('swipe_tickets', [])])].slice(0, 100));
export const savedCodes = () => store.get('swipe_tickets', []);
