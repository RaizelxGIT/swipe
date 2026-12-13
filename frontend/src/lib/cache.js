// Remembers what the API returned so pages you've already seen open instantly and refresh quietly behind the scenes
// (stale-while-revalidate). Kept per signed-in person: logging in or out empties it. Any change you make (a purchase, an edit, a
// refund) empties it too, so you never act on an out-of-date screen.
const MAX = 120;
const mem = new Map();
let scope = 'anon';

export const cache = {
  scope: () => scope,
  setScope(s) { if (s !== scope) { scope = s; mem.clear(); } },
  get: key => mem.get(key),
  set(key, data) { mem.delete(key); mem.set(key, { data, at: Date.now() }); if (mem.size > MAX) mem.delete(mem.keys().next().value); },
  clear: () => mem.clear()
};
