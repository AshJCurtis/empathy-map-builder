/* Run the service first: npx wrangler dev --port 8799 --var LOCAL:1 --var ALLOWED:https://t.test */
const U = 'http://localhost:8799', H = { Origin: 'https://t.test' };
let bad = 0; const is = (name, ok) => { console.log(ok ? 'pass' : 'FAIL', name); if (!ok) bad++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), key = () => crypto.randomUUID().replace(/-/g, '');
const make = async () => (await fetch(U + '/maps', { method: 'POST', headers: H })).json();
import WebSocket from 'ws';
const join = (code, hi) => new Promise((r) => { const ws = new WebSocket(U.replace('http', 'ws') + '/maps/' + code, { headers: H }), got = []; ws.on('message', (d) => got.push(JSON.parse(d))); ws.on('open', () => { if (hi) ws.send(JSON.stringify(hi)); setTimeout(() => r({ ws, got, last: () => got.at(-1), say: async (m) => { ws.send(JSON.stringify(m)); await wait(120); return got.at(-1); } }), 250); }); ws.on('error', () => r({ got, dead: true })); });

is('other websites are refused', (await fetch(U + '/maps', { method: 'POST', headers: { Origin: 'https://evil.test' } })).status === 403);
const a = await make(); is('makes a 6 letter code', /^[A-Z]{6}$/.test(a.code) && a.key.length === 32);
const h = await join(a.code, { t: 'hi', role: 'host', key: a.key }); is('leader gets in', h.last()?.t === 'all');
is('wrong leader key is refused', (await join(a.code, { t: 'hi', role: 'host', key: key() })).last()?.t === 'not_allowed');
is('leader saves the map', (await h.say({ t: 'set', id: 'meta', v: { type: 'meta', audience: 'x' }, n: 1 })).t === 'ok');
const gk = key(), g = await join(a.code, { t: 'hi', role: 'guest', key: gk, pid: 'jo' }); is('guest sees the map', g.last().items.length === 1);
is('guest adds a name', (await g.say({ t: 'set', id: 'jo', v: { type: 'person', name: 'Jo' }, n: 2 })).t === 'ok');
is('guest adds a note', (await g.say({ t: 'set', id: 'n1', v: { type: 'note', by: 'jo', text: 'hi' }, n: 3 })).t === 'ok');
is('leader sees it', h.last().id === 'n1');
await h.say({ t: 'set', id: 'n2', v: { type: 'note', by: '', text: 'leader' }, n: 4 });
for (const [n, m] of [['guest cannot change the map', { t: 'set', id: 'meta', v: { type: 'meta' } }], ['guest cannot change others notes', { t: 'set', id: 'n2', v: { type: 'note', by: 'jo', text: 'x' } }], ['guest cannot delete others notes', { t: 'del', id: 'n2' }], ['guest cannot write as someone else', { t: 'set', id: 'n3', v: { type: 'note', by: 'sam' } }], ['guest cannot end the map', { t: 'end', id: 'x' }], ['huge notes are refused', { t: 'set', id: 'n4', v: { type: 'note', by: 'jo', text: 'x'.repeat(5000) } }]]) is(n, (await g.say(m)).t === 'no');
is('nobody can pose as Jo', (await join(a.code, { t: 'hi', role: 'guest', key: key(), pid: 'jo' })).last()?.t === 'not_allowed');
g.ws.close(); const g2 = await join(a.code, { t: 'hi', role: 'guest', key: gk, pid: 'jo' }); is('Jo can come back', g2.last().items.length === 4);
await h.say({ t: 'end', id: 'x' }); is('ending tells guests', g2.last().t === 'gone');
is('map is gone', (await join(a.code, { t: 'hi', role: 'host', key: a.key })).got[0]?.t === 'none');
let r; for (let i = 0; i < 22; i++) r = await join('BBBBBB', null); is('guessing codes gets blocked', r.got[0]?.t === 'slow_down');
console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0);
