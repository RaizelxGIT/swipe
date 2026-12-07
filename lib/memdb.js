// In-memory stand-in for the subset of the MongoDB driver this app uses.
// For local development and automated tests only: data disappears when the server stops.
const cmpVals = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const clone = v => (v instanceof Date ? new Date(v) : Buffer.isBuffer(v) ? Buffer.from(v) : v && typeof v === 'object' ? structuredCloneSafe(v) : v);
function structuredCloneSafe(o) {
  if (Array.isArray(o)) return o.map(clone);
  const out = {};
  for (const k of Object.keys(o)) out[k] = clone(o[k]);
  return out;
}

function matchCond(val, cond) {
  if (cond instanceof RegExp) return typeof val === 'string' && cond.test(val);
  if (cond && typeof cond === 'object' && !(cond instanceof Date) && Object.keys(cond).some(k => k.startsWith('$'))) {
    for (const [op, arg] of Object.entries(cond)) {
      if (op === '$options') continue;
      if (op === '$eq') { if (!eq(val, arg)) return false; }
      else if (op === '$ne') { if (eq(val, arg)) return false; }
      else if (op === '$gt') { if (!(val !== undefined && val !== null && val > arg)) return false; }
      else if (op === '$gte') { if (!(val !== undefined && val !== null && val >= arg)) return false; }
      else if (op === '$lt') { if (!(val !== undefined && val !== null && val < arg)) return false; }
      else if (op === '$lte') { if (!(val !== undefined && val !== null && val <= arg)) return false; }
      else if (op === '$in') { if (!arg.some(a => eq(val, a))) return false; }
      else if (op === '$nin') { if (arg.some(a => eq(val, a))) return false; }
      else if (op === '$exists') { if ((val !== undefined) !== !!arg) return false; }
      else if (op === '$regex') { const re = arg instanceof RegExp ? arg : new RegExp(arg, cond.$options || ''); if (!(typeof val === 'string' && re.test(val))) return false; }
      else throw new Error('memdb: unsupported operator ' + op);
    }
    return true;
  }
  return eq(val, cond);
}
function eq(a, b) {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a === undefined && b === null) return true;
  return a === b;
}
function matches(doc, filter) {
  for (const [k, cond] of Object.entries(filter || {})) {
    if (k === '$or') { if (!cond.some(f => matches(doc, f))) return false; }
    else if (k === '$and') { if (!cond.every(f => matches(doc, f))) return false; }
    else if (k.startsWith('$')) throw new Error('memdb: unsupported operator ' + k);
    else if (!matchCond(doc[k], cond)) return false;
  }
  return true;
}
function project(doc, p) {
  const out = clone(doc);
  if (!p) return out;
  const inc = Object.entries(p).filter(([k, v]) => v && k !== '_id').map(([k]) => k);
  if (inc.length) { const o = {}; for (const k of inc) if (k in out) o[k] = out[k]; return o; }
  for (const [k, v] of Object.entries(p)) if (!v) delete out[k];
  return out;
}
function applyUpdate(doc, update) {
  for (const [op, spec] of Object.entries(update)) {
    if (op === '$set') Object.assign(doc, clone(spec));
    else if (op === '$inc') for (const [k, n] of Object.entries(spec)) doc[k] = (doc[k] || 0) + n;
    else if (op === '$unset') for (const k of Object.keys(spec)) delete doc[k];
    else throw new Error('memdb: unsupported update operator ' + op);
  }
}
function sorter(spec) {
  const keys = Object.entries(spec || {});
  return (a, b) => { for (const [k, dir] of keys) { const c = cmpVals(a[k], b[k]); if (c) return c * dir; } return 0; };
}

class Cursor {
  constructor(docs, projection) { this.docs = docs; this.p = projection; this._skip = 0; this._limit = 0; }
  sort(spec) { this.docs = [...this.docs].sort(sorter(spec)); return this; }
  skip(n) { this._skip = n; return this; }
  limit(n) { this._limit = n; return this; }
  async toArray() { let d = this.docs.slice(this._skip); if (this._limit) d = d.slice(0, this._limit); return d.map(x => project(x, this.p)); }
}

class Collection {
  constructor() { this.docs = []; this.unique = []; }
  _check(doc, ignore) {
    for (const keys of this.unique)
      if (this.docs.some(d => d !== ignore && keys.every(k => d[k] !== undefined && eq(d[k], doc[k])))) { const e = new Error('E11000 duplicate key error'); e.code = 11000; throw e; }
  }
  async createIndex(spec, opts = {}) { if (opts.unique) this.unique.push(Object.keys(spec)); return 'ok'; }
  async insertOne(doc) { const c = clone(doc); this._check(c); this.docs.push(c); return { acknowledged: true }; }
  async insertMany(docs) { const cs = docs.map(clone); for (const c of cs) { this._check(c); this.docs.push(c); } return { acknowledged: true, insertedCount: cs.length }; }
  async findOne(filter, opts = {}) {
    let d = this.docs.filter(x => matches(x, filter));
    if (opts.sort) d = d.sort(sorter(opts.sort));
    return d[0] ? project(d[0], opts.projection) : null;
  }
  find(filter, opts = {}) { return new Cursor(this.docs.filter(x => matches(x, filter)), opts.projection); }
  async countDocuments(filter) { return this.docs.filter(x => matches(x, filter)).length; }
  async updateOne(filter, update) {
    const d = this.docs.find(x => matches(x, filter));
    if (!d) return { matchedCount: 0, modifiedCount: 0 };
    const next = clone(d); applyUpdate(next, update); this._check(next, d); Object.assign(d, next);
    return { matchedCount: 1, modifiedCount: 1 };
  }
  async updateMany(filter, update) {
    const hits = this.docs.filter(x => matches(x, filter));
    for (const d of hits) applyUpdate(d, update);
    return { matchedCount: hits.length, modifiedCount: hits.length };
  }
  async findOneAndUpdate(filter, update, opts = {}) {
    const d = this.docs.find(x => matches(x, filter));
    if (!d) return null;
    const before = clone(d);
    applyUpdate(d, update);
    return project(opts.returnDocument === 'after' ? d : before, opts.projection);
  }
  async deleteOne(filter) { const i = this.docs.findIndex(x => matches(x, filter)); if (i >= 0) this.docs.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; }
  async deleteMany(filter) { const n = this.docs.length; this.docs = this.docs.filter(x => !matches(x, filter)); return { deletedCount: n - this.docs.length }; }
}

function createMemoryDb() {
  const cols = {};
  return new Proxy({}, { get: (_, name) => (typeof name === 'string' ? (cols[name] ||= new Collection()) : undefined) });
}
module.exports = { createMemoryDb };
