/* The live part of the empathy map builder.
   Each map is one Room. It keeps the notes, passes changes to everyone in the session,
   and deletes itself 30 days after the last change. */
import { DurableObject } from 'cloudflare:workers';

const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
const CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{6}$/;
const KEY = /^[0-9a-f]{32}$/;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const DAY = 86400000;
const KEEP_DAYS = 30;
const MAX_PEOPLE = 40;
const MAX_ITEMS = 600;
const NOT_IN_YET = 10000;

/* What each kind of item may hold. A number is the longest text allowed. Anything else is thrown away */
const NUM = 'number', YES = 'boolean';
const SHAPE = {
  person: { name: 60, at: NUM, room: YES },
  note: { step: 20, text: 600, sure: YES, src: 20, by: 40, at: NUM, re: 40, ref: 600 },
  idea: { text: 600, by: 40, at: NUM },
  do: { kind: 20, text: 600, who: 200, due: 10, note: 40, nt: 300, hunch: YES, by: 40, at: NUM },
  meta: { audience: 400, doing: 400, view: 20, at: NUM, step: NUM, pi: NUM, ink: NUM, calm: YES, auto: YES, ai: YES, eg: YES },
};
const plain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const text = (v, max) => typeof v === 'string' && v.length <= max;
/* returns a safe copy, or null if something is the wrong kind of thing */
function tidy(v) {
  const shape = plain(v) && Object.hasOwn(SHAPE, v.type) && SHAPE[v.type];
  if (!shape) return null;
  const out = { type: v.type };
  for (const [k, want] of Object.entries(shape)) {
    if (v[k] === undefined || v[k] === null) continue;
    if (typeof want === 'number' ? !text(v[k], want) : typeof v[k] !== want) return null;
    out[k] = v[k];
  }
  if (v.type !== 'meta') return out;
  if (v.close !== undefined) { if (!plain(v.close) || !text(v.close.a ?? '', 1000) || !text(v.close.b ?? '', 1000)) return null; out.close = { a: v.close.a ?? '', b: v.close.b ?? '' }; }
  if (v.checks !== undefined) { if (!plain(v.checks)) return null; out.checks = {}; for (const [k, t] of Object.entries(v.checks)) { if (!ID.test(k) || !text(t, 300)) return null; out.checks[k] = t; } }
  if (v.qs !== undefined) {
    if (!plain(v.qs)) return null; out.qs = {};
    for (const [k, q] of Object.entries(v.qs)) {
      if (!ID.test(k) || !plain(q) || !text(q.label ?? '', 100) || !text(q.text ?? '', 1000)) return null;
      const o = out.qs[k] = { label: q.label ?? '', text: q.text ?? '' };
      if (q.re !== undefined) { if (!text(q.re, 40)) return null; o.re = q.re; }
      if (plain(q.back)) { if (!text(q.back.label ?? '', 100) || !text(q.back.text ?? '', 1000)) return null; o.back = { label: q.back.label ?? '', text: q.back.text ?? '' }; }
    }
  }
  return out;
}

/* The only things we count. These are totals for each day, with nothing about who did what */
const VISIT = ['open', 'phone', 'example', 'poster', 'sheet', 'text', 'from-linkedin', 'from-google', 'from-github', 'from-other', 'from-direct', 'from-guest'];

/* One home can use billions of new-style (IPv6) addresses, so treat the whole home as one */
function home(ip) {
  if (!ip.includes(':')) return ip;
  const [a, b] = ip.split('::'), left = a ? a.split(':') : [], right = b ? b.split(':') : [];
  const all = b === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return all.slice(0, 4).map((x) => parseInt(x, 16) || 0).join(':');
}

const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const hash = async (text) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
/* 240 is the largest multiple of 20 under 256, so every letter is equally likely */
const newCode = () => { let c = ''; while (c.length < 6) for (const b of random(12)) if (b < 240 && c.length < 6) c += LETTERS[b % 20]; return c; };

const counts = (env) => (env.LOCAL ? env.STATS : env.STATS.jurisdiction('eu')).getByName('all');
/* keep stored notes in the EU. Local testing can't do this, so LOCAL turns it off there */
const rooms = (env) => (env.LOCAL ? env.ROOMS : env.ROOMS.jurisdiction('eu'));

export default {
  async fetch(request, env) {
    const url = new URL(request.url), origin = request.headers.get('Origin') || '';
    const allowed = env.ALLOWED.split(',').map((s) => s.trim()).includes(origin);
    const cors = { 'Access-Control-Allow-Origin': allowed ? origin : 'null', 'Access-Control-Allow-Methods': 'POST', 'Vary': 'Origin', 'Cache-Control': 'no-store' };
    const reply = (body, status = 200) => Response.json(body, { status, headers: cors });

    if (url.pathname === '/') return new Response('The empathy map service is running.', { headers: { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' } });
    if (!allowed) return reply({ error: 'not_allowed' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const who = await hash('gate:' + home(request.headers.get('CF-Connecting-IP') || 'local'));
    const gate = env.GATE.getByName(who.slice(0, 32));

    if (url.pathname === '/maps' && request.method === 'POST') {
      if (!(await gate.pass('make', 30))) return reply({ error: 'slow_down' }, 429);
      for (let i = 0; i < 5; i++) {
        const code = newCode(), key = hex(random(16));
        if (await rooms(env).getByName(code).open(await hash(key), url.searchParams.has('quiet'))) return reply({ code, key });
      }
      return reply({ error: 'try_again' }, 503);
    }

    if (url.pathname === '/count' && request.method === 'POST') {
      const raw = await request.text(); let l; try { l = JSON.parse(raw); } catch {}
      if (raw.length < 300 && Array.isArray(l) && (await gate.pass('count', 60))) await counts(env).add([...new Set(l)].filter((x) => VISIT.includes(x)).slice(0, 4));
      return new Response(null, { status: 204, headers: cors });
    }
    if (url.pathname === '/stats' && request.method === 'POST') {
      if (!env.STATS_KEY) return reply({ error: 'off' }, 503);
      if (env.STATS_KEY.length < 12) return reply({ error: 'too_short' }, 422);
      if (await gate.blocked('stats', 8)) return reply({ error: 'slow_down' }, 429);
      const raw = await request.text();
      if (raw.length > 300 || (await hash('stats:' + raw)) !== (await hash('stats:' + env.STATS_KEY))) { await gate.pass('stats', 8); return reply({ error: 'wrong' }, 401); }
      return reply({ days: await counts(env).read() });
    }

    const m = url.pathname.match(/^\/maps\/([A-Z]{6})$/);
    if (m && CODE.test(m[1]) && request.headers.get('Upgrade') === 'websocket') {
      const room = rooms(env).getByName(m[1]);
      /* count wrong codes, so nobody can sit and guess them */
      if ((await gate.blocked('miss', 20)) || !(await gate.pass('join', 600))) return refuse('slow_down');
      if (!(await room.exists())) { await gate.pass('miss', 20); return refuse('none'); }
      return room.fetch(request);
    }
    return reply({ error: 'not_found' }, 404);
  },
};

/* say why, then hang up. A browser can't read the reason from a failed connection */
function refuse(why) {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept(); server.send(JSON.stringify({ t: why })); server.close(4004, why);
  return new Response(null, { status: 101, webSocket: client });
}

/* counts tries from one address over 10 minutes, in memory only. The address itself is never kept */
export class Gate extends DurableObject {
  tries = {};
  recent(name) { return (this.tries[name] = (this.tries[name] || []).filter((t) => Date.now() - t < 600000)); }
  blocked(name, max) { return this.recent(name).length >= max; }
  pass(name, max) { const l = this.recent(name); if (l.length >= max) return false; l.push(Date.now()); return true; }
}

/* Totals for each day. No names, notes, codes, addresses or cookies */
export class Stats extends DurableObject {
  constructor(ctx, env) { super(ctx, env); ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS days (day TEXT, name TEXT, n INTEGER, PRIMARY KEY (day, name))'); }
  add(names) {
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
    for (const x of names) this.ctx.storage.sql.exec('INSERT INTO days VALUES (?, ?, 1) ON CONFLICT(day, name) DO UPDATE SET n = n + 1', day, x);
  }
  read() { return this.ctx.storage.sql.exec("SELECT day, name, n FROM days WHERE day > date('now', '-400 days') ORDER BY day").toArray(); }
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.busy = new WeakMap();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  /* asking a room that was never made must not leave anything behind */
  made() { return this.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='room'").toArray().length > 0; }
  exists() { return this.made(); }
  /* small settings: the door, the furthest question reached, and whether to count this map */
  flag(k, v) {
    this.sql.exec('CREATE TABLE IF NOT EXISTS flags (k TEXT PRIMARY KEY, v INTEGER)');
    if (v !== undefined) this.sql.exec('INSERT INTO flags VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v);
    return this.sql.exec('SELECT v FROM flags WHERE k = ?', k).toArray()[0]?.v || 0;
  }
  /* counting must never get in the way of a session */
  tally(names) { if (names.length && !this.flag('quiet')) this.ctx.waitUntil(counts(this.env).add(names).catch(() => {})); }
  /* 1 to 6 are the questions, 7 is decisions and 8 is the finished map */
  progress(v) {
    const now = v.view === 'box' ? 8 : v.view === 'plan' ? 7 : v.view === 'step' ? Math.min(6, Math.max(1, (v.step | 0) + 1)) : 0, was = this.flag('far');
    if (now <= was) return;
    this.flag('far', now); this.tally(Array.from({ length: now - was }, (_, i) => 'reach-' + (was + i + 1)));
  }
  async open(keyHash, quiet) {
    if (this.made()) return false;
    this.sql.exec('CREATE TABLE room (host TEXT, touched INTEGER)');
    this.sql.exec('CREATE TABLE items (id TEXT PRIMARY KEY, v TEXT)');
    this.sql.exec('CREATE TABLE guests (pid TEXT PRIMARY KEY, key TEXT)');
    this.sql.exec('INSERT INTO room VALUES (?, ?)', keyHash, Date.now());
    await this.ctx.storage.setAlarm(Date.now() + KEEP_DAYS * DAY);
    if (quiet) this.flag('quiet', 1);
    this.tally(['map']);
    return true;
  }
  async touch() {
    const r = this.sql.exec('SELECT touched FROM room').one();
    if (Date.now() - r.touched < 3600000) return;
    this.sql.exec('UPDATE room SET touched = ?', Date.now());
    await this.ctx.storage.setAlarm(Date.now() + KEEP_DAYS * DAY);
  }
  async alarm() { await this.wipe(); }
  async wipe() {
    await this.ctx.storage.deleteAll();
    for (const s of this.ctx.getWebSockets()) { try { s.send('{"t":"gone"}'); s.close(4000, 'gone'); } catch {} }
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    /* people who connect but never say who they are can't take up the seats */
    for (const s of this.ctx.getWebSockets('new')) if (!s.deserializeAttachment() && Date.now() - Number(this.ctx.getTags(s)[1]) > NOT_IN_YET) { try { s.close(4001, 'late'); } catch {} }
    this.ctx.acceptWebSocket(server, ['new', String(Date.now())]);
    if (this.ctx.getWebSockets().length > MAX_PEOPLE) { server.send('{"t":"full"}'); server.close(4003, 'full'); }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (typeof raw !== 'string' || raw.length > 60000 || !m || typeof m !== 'object') return;
    if (!this.made()) { ws.send('{"t":"none"}'); return ws.close(4004, 'none'); }
    const me = ws.deserializeAttachment();
    if (!me) return this.hello(ws, m);

    const no = (why) => ws.send(JSON.stringify({ t: 'no', n: m.n, why }));
    if (this.tooFast(ws)) return no('slow_down');

    if (m.t === 'end') { if (me.role === 'host') await this.wipe(); else no('not_allowed'); return; }
    if (m.t === 'lock') {
      if (me.role !== 'host') return no('not_allowed');
      this.flag('locked', m.on ? 1 : 0); return ws.send(JSON.stringify({ t: 'ok', n: m.n }));
    }
    if (typeof m.id !== 'string' || !ID.test(m.id)) return no('bad');
    const row = this.sql.exec('SELECT v FROM items WHERE id = ?', m.id).toArray()[0], old = row && JSON.parse(row.v);

    if (m.t === 'set') {
      const v = tidy(m.v);
      if (!v || (v.type === 'meta') !== (m.id === 'meta')) return no('bad');
      const json = JSON.stringify(v);
      if (json.length > (v.type === 'meta' ? 40000 : 4000)) return no('too_big');
      if (me.role !== 'host' && !this.mine(me, m.id, v, old)) return no('not_allowed');
      if (!old && this.sql.exec('SELECT COUNT(*) AS c FROM items').one().c >= MAX_ITEMS) return no('full');
      this.sql.exec('INSERT INTO items VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET v = excluded.v', m.id, json);
      m.v = v;
      if (v.type === 'meta') this.progress(v);
      else if (v.type === 'person' && !old && me.role === 'guest') { this.tally(this.flag('group') ? ['guest'] : ['guest', 'group']); this.flag('group', 1); }
    } else if (m.t === 'del') {
      if (me.role !== 'host' && !(old && this.mine(me, m.id, old, old))) return no('not_allowed');
      this.sql.exec('DELETE FROM items WHERE id = ?', m.id);
      if (me.role === 'host' && old?.type === 'person') this.remove(m.id);
    } else return no('bad');

    await this.touch();
    ws.send(JSON.stringify({ t: 'ok', n: m.n }));
    const news = JSON.stringify(m.t === 'set' ? { t: 'set', id: m.id, v: m.v } : { t: 'del', id: m.id });
    for (const s of this.ctx.getWebSockets()) if (s !== ws && s.deserializeAttachment()) { try { s.send(news); } catch {} }
  }

  /* removing someone ends their connection and stops their key working */
  remove(pid) {
    this.sql.exec("UPDATE guests SET key = 'removed' WHERE pid = ?", pid);
    for (const s of this.ctx.getWebSockets()) if (s.deserializeAttachment()?.pid === pid) { try { s.send('{"t":"out"}'); s.close(4005, 'out'); } catch {} }
  }

  /* guests can add and change their own name and their own notes, and nothing else */
  mine(me, id, v, old) {
    if (v.type === 'person') return id === me.pid && (!old || old.type === 'person');
    return v.type !== 'meta' && v.by === me.pid && (!old || old.by === me.pid);
  }

  async hello(ws, m) {
    const bad = (why) => { ws.send(JSON.stringify({ t: why })); ws.close(4001, why); };
    if (m.t !== 'hi' || typeof m.key !== 'string' || !KEY.test(m.key)) return bad('not_allowed');
    const h = await hash(m.key);
    if (m.role === 'host') {
      if (h !== this.sql.exec('SELECT host FROM room').one().host) return bad('not_allowed');
      ws.serializeAttachment({ role: 'host' });
    } else {
      if (typeof m.pid !== 'string' || !ID.test(m.pid) || m.pid === 'meta') return bad('not_allowed');
      const g = this.sql.exec('SELECT key FROM guests WHERE pid = ?', m.pid).toArray()[0];
      if (g && g.key !== h) return bad(g.key === 'removed' ? 'out' : 'not_allowed');
      if (!g) {
        if (this.flag('locked')) return bad('locked');
        if (this.sql.exec('SELECT COUNT(*) AS c FROM guests').one().c >= 300) return bad('full');
        this.sql.exec('INSERT INTO guests VALUES (?, ?)', m.pid, h);
      }
      ws.serializeAttachment({ role: 'guest', pid: m.pid });
    }
    /* maps made before 23 December 2026 also asked for a job. Remove it when they're next opened */
    for (const r of this.sql.exec("SELECT id, v FROM items WHERE v LIKE '%\"job\"%'").toArray()) { const v = JSON.parse(r.v); if (v.type === 'person' && 'job' in v) { delete v.job; this.sql.exec('UPDATE items SET v = ? WHERE id = ?', JSON.stringify(v), r.id); } }
    const items = this.sql.exec('SELECT id, v FROM items').toArray().map((r) => [r.id, JSON.parse(r.v)]);
    ws.send(JSON.stringify({ t: 'all', items, ...(m.role === 'host' ? { locked: !!this.flag('locked') } : {}) }));
  }

  tooFast(ws) {
    const now = Date.now(), l = (this.busy.get(ws) || []).filter((t) => now - t < 10000);
    l.push(now); this.busy.set(ws, l); return l.length > 120;
  }
  webSocketClose() {}
  webSocketError() {}
}
