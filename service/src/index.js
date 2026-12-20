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
const TYPES = ['meta', 'person', 'note', 'idea', 'do'];

const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const hash = async (text) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
/* 240 is the largest multiple of 20 under 256, so every letter is equally likely */
const newCode = () => { let c = ''; while (c.length < 6) for (const b of random(12)) if (b < 240 && c.length < 6) c += LETTERS[b % 20]; return c; };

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

    const who = await hash('gate:' + (request.headers.get('CF-Connecting-IP') || 'local'));
    const gate = env.GATE.getByName(who.slice(0, 32));

    if (url.pathname === '/maps' && request.method === 'POST') {
      if (!(await gate.pass('make', 30))) return reply({ error: 'slow_down' }, 429);
      for (let i = 0; i < 5; i++) {
        const code = newCode(), key = hex(random(16));
        if (await rooms(env).getByName(code).open(await hash(key))) return reply({ code, key });
      }
      return reply({ error: 'try_again' }, 503);
    }

    const m = url.pathname.match(/^\/maps\/([A-Z]{6})$/);
    if (m && CODE.test(m[1]) && request.headers.get('Upgrade') === 'websocket') {
      const room = rooms(env).getByName(m[1]);
      /* count wrong codes, so nobody can sit and guess them */
      if (await gate.blocked('miss', 20)) return refuse('slow_down');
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
  async open(keyHash) {
    if (this.made()) return false;
    this.sql.exec('CREATE TABLE room (host TEXT, touched INTEGER)');
    this.sql.exec('CREATE TABLE items (id TEXT PRIMARY KEY, v TEXT)');
    this.sql.exec('CREATE TABLE guests (pid TEXT PRIMARY KEY, key TEXT)');
    this.sql.exec('INSERT INTO room VALUES (?, ?)', keyHash, Date.now());
    await this.ctx.storage.setAlarm(Date.now() + KEEP_DAYS * DAY);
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
    this.ctx.acceptWebSocket(server);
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
    if (!ID.test(m.id || '')) return no('bad');
    const row = this.sql.exec('SELECT v FROM items WHERE id = ?', m.id).toArray()[0], old = row && JSON.parse(row.v);

    if (m.t === 'set') {
      const v = m.v;
      if (!v || typeof v !== 'object' || Array.isArray(v) || !TYPES.includes(v.type) || (v.type === 'meta') !== (m.id === 'meta')) return no('bad');
      const text = JSON.stringify(v);
      if (text.length > (v.type === 'meta' ? 40000 : 4000)) return no('too_big');
      if (me.role !== 'host' && !this.mine(me, m.id, v, old)) return no('not_allowed');
      if (!old && this.sql.exec('SELECT COUNT(*) AS c FROM items').one().c >= MAX_ITEMS) return no('full');
      this.sql.exec('INSERT INTO items VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET v = excluded.v', m.id, text);
    } else if (m.t === 'del') {
      if (me.role !== 'host' && !(old && this.mine(me, m.id, old, old))) return no('not_allowed');
      this.sql.exec('DELETE FROM items WHERE id = ?', m.id);
    } else return no('bad');

    await this.touch();
    ws.send(JSON.stringify({ t: 'ok', n: m.n }));
    const news = JSON.stringify(m.t === 'set' ? { t: 'set', id: m.id, v: m.v } : { t: 'del', id: m.id });
    for (const s of this.ctx.getWebSockets()) if (s !== ws && s.deserializeAttachment()) { try { s.send(news); } catch {} }
  }

  /* guests can add and change their own name and their own notes, and nothing else */
  mine(me, id, v, old) {
    if (v.type === 'person') return id === me.pid && (!old || old.type === 'person');
    return v.type !== 'meta' && v.by === me.pid && (!old || old.by === me.pid);
  }

  async hello(ws, m) {
    const bad = (why) => { ws.send(JSON.stringify({ t: why })); ws.close(4001, why); };
    if (m.t !== 'hi' || !KEY.test(m.key || '')) return bad('not_allowed');
    const h = await hash(m.key);
    if (m.role === 'host') {
      if (h !== this.sql.exec('SELECT host FROM room').one().host) return bad('not_allowed');
      ws.serializeAttachment({ role: 'host' });
    } else {
      if (!ID.test(m.pid || '') || m.pid === 'meta') return bad('not_allowed');
      const g = this.sql.exec('SELECT key FROM guests WHERE pid = ?', m.pid).toArray()[0];
      if (g && g.key !== h) return bad('not_allowed');
      if (!g) {
        if (this.sql.exec('SELECT COUNT(*) AS c FROM guests').one().c >= 300) return bad('full');
        this.sql.exec('INSERT INTO guests VALUES (?, ?)', m.pid, h);
      }
      ws.serializeAttachment({ role: 'guest', pid: m.pid });
    }
    const items = this.sql.exec('SELECT id, v FROM items').toArray().map((r) => [r.id, JSON.parse(r.v)]);
    ws.send(JSON.stringify({ t: 'all', items }));
  }

  tooFast(ws) {
    const now = Date.now(), l = (this.busy.get(ws) || []).filter((t) => now - t < 10000);
    l.push(now); this.busy.set(ws, l); return l.length > 120;
  }
  webSocketClose() {}
  webSocketError() {}
}
