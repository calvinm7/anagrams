import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createApp } from '../src/app.js';
import { Dictionary } from '../src/dictionary.js';
import { TIMING } from '../src/room.js';

// Stands in for Redis: one set of rooms, several servers listening.
class SharedStore {
  static rooms = new Map();
  static listeners = new Set();
  #mine = new Map();
  async load(code) { await tick(); return SharedStore.rooms.get(code)?.saved ?? null; }
  async save(code, version, saved, message) {
    await tick();
    if ((SharedStore.rooms.get(code)?.version ?? 0) !== version) return false;
    SharedStore.rooms.set(code, { version: version + 1, saved });
    for (const l of SharedStore.listeners) if (l.code === code) setTimeout(() => l.fn(message), Math.random() * 4);
    return true;
  }
  async subscribe(code, fn) { const l = { code, fn }; this.#mine.set(code, l); SharedStore.listeners.add(l); }
  async unsubscribe(code) { SharedStore.listeners.delete(this.#mine.get(code)); }
}
const tick = () => new Promise(r => setTimeout(r, Math.random() * 3));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, ms = 3000, label) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (what()) return;
  assert.fail(`never happened: ${what} ${label?.() ?? ''}`);
};

const dict = new Dictionary(['RID', 'EAT', 'TEA']);
async function server(options) {
  const s = http.createServer(createApp({ store: new SharedStore(), dict, timing: { ...TIMING, turnMs: 60, graceMs: 20, finalMs: 200, awayMs: 150 }, ...options }));
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${s.address().port}/api/`;
  return {
    port: s.address().port,
    stop: () => { s.close(); s.closeAllConnections(); },
    post: async (path, body) => { const r = await fetch(base + path, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; },
    listen(seat) {
      const seen = { state: null, notices: [], opens: 0, stop: new AbortController() };
      (async () => {
        while (!seen.stop.signal.aborted) try {
          const res = await fetch(`${base}events?code=${seat.code}&token=${seat.token}`, { signal: seen.stop.signal });
          seen.opens++;
          let text = '';
          for await (const chunk of res.body) {
            text += Buffer.from(chunk);
            for (let i; (i = text.indexOf('\n\n')) >= 0; text = text.slice(i + 2)) {
              const [, event, data] = /event: (\w+)\ndata: (.*)/.exec(text.slice(0, i)) ?? [];
              if (event === 'state') seen.state = JSON.parse(data);
              if (event === 'notice') seen.notices.push(JSON.parse(data).text);
            }
          }
        } catch {}
      })();
      return seen;
    },
  };
}

test('two servers run one room together, through reconnects, to the end', { timeout: 40000 }, async t => {
  const one = await server({ streamMs: 400 }), two = await server({ streamMs: 550 });
  const listeners = [];
  t.after(() => { listeners.forEach(l => l.stop.abort()); one.stop(); two.stop(); });
  const ann = await one.post('create', { name: 'Ann' });
  const bo = await two.post('join', { code: ann.code.toLowerCase(), name: 'Bo' });
  assert.equal((await two.post('join', { code: 'XXXX', name: 'Bo' })).status, 404);
  const a = one.listen(ann), b = two.listen(bo);
  listeners.push(a, b);
  await until(() => a.state?.players.length === 2 && b.state?.players.length === 2);
  await two.post('act', { ...ann, type: 'start' });
  await until(() => a.state.phase === 'playing' && b.state.phase === 'playing');

  // Tiles flip exactly once per turn even though both servers keep time.
  const from = a.state.tiles.filter(t => t.letter).length, began = Date.now();
  await sleep(1500);
  const flips = b.state.tiles.filter(t => t.letter).length - from, most = (Date.now() - began) / 60 + 2;
  assert.ok(flips > 8 && flips <= most, `${flips} flips, at most ${most}`);
  assert.ok(a.opens > 1 && b.opens > 1);
  assert.ok(a.state.players.every(p => p.connected));

  // Several calls at the same instant: only one can win.
  const word = ['RID', 'EAT', 'TEA'];
  await until(() => { const up = a.state.tiles.map(t => t.letter); return [...'EAT'].every(l => up.includes(l)); }, 8000);
  await Promise.all([ann, bo, ann, bo].map((p, i) => [one, two][i % 2].post('act', { ...p, type: 'claim', words: [word[1]], at: Date.now() })));
  await until(() => a.state.words.length && b.state.words.length);
  // Someone who is reconnecting at that instant can miss the message, but never the word.
  assert.ok([...a.notices, ...b.notices].some(n => / got EAT$/.test(n)));
  // With two full sets of letters showing, a second EAT is fair; no tile may be used twice.
  const used = a.state.words.flatMap(w => w.tiles), shown = l => a.state.tiles.filter(x => x.letter === l).length;
  assert.equal(new Set(used).size, used.length);
  assert.ok(a.state.words.length <= Math.min(...[...'EAT'].map(shown)));
  await until(() => a.state.phase === 'over' && b.state.phase === 'over', 15000);
  assert.deepEqual(a.state.words, b.state.words);

  b.stop.abort();
  await until(() => a.state.players.some(p => !p.connected));
});

test('rejoining while the last connection closes still gets live updates', { timeout: 30000 }, async t => {
  const one = await server({ timing: { ...TIMING, turnMs: 60000 } });
  const listeners = [];
  t.after(() => { listeners.forEach(l => l.stop.abort()); one.stop(); });
  const ann = await one.post('create', { name: 'Ann' }), bo = await one.post('join', { code: ann.code, name: 'Bo' });
  let last = one.listen(ann);
  await until(() => last.state);
  await one.post('act', { ...ann, type: 'start' });
  for (let i = 0; i < 40; i++) {
    const next = one.listen(ann);
    last.stop.abort();
    await sleep(Math.random() * 6);
    if (i % 4 === 0) { const brief = one.listen(bo); await sleep(Math.random() * 4); brief.stop.abort(); }
    listeners.push(next);
    await until(() => next.state);
    const s = next.state, up = s.tiles.filter(x => x.letter).length;
    await one.post('act', { ...(s.turnId === s.you ? ann : bo), type: 'flip', tileId: s.tiles.find(x => !x.letter).id });
    await until(() => next.state.tiles.filter(x => x.letter).length > up, 2000);
    last = next;
  }
});

test('a connection too slow to finish closing does not bring the server down', { timeout: 20000 }, async t => {
  const one = await server({ streamMs: 1500, timing: { ...TIMING, turnMs: 20 } });
  const sockets = [];
  t.after(() => { sockets.forEach(s => s.destroy()); one.stop(); });
  const ann = await one.post('create', { name: 'Ann' }), bo = await one.post('join', { code: ann.code, name: 'Bo' });
  for (const { code, token } of [ann, bo]) {
    const socket = net.connect(one.port, '127.0.0.1').on('error', () => {});
    socket.write(`GET /api/events?code=${code}&token=${token} HTTP/1.1\r\nHost: x\r\n\r\n`);
    if (token === bo.token) socket.pause(); // Bo's phone stops reading
    else socket.resume();
    sockets.push(socket);
  }
  await sleep(200);
  await one.post('act', { ...ann, type: 'start' });
  // The state is sent on every change, so Bo's connection backs up and is still closing when more arrives.
  for (const end = Date.now() + 4000; Date.now() < end;) await Promise.all(Array.from({ length: 5 }, () => one.post('act', { ...ann, type: 'claim', words: ['ZZZ'], at: Date.now() })));
  assert.equal((await one.post('act', { ...ann, type: 'check' })).status, 200);
});

test('closing one of two tabs with the same seat tells the other to reconnect', { timeout: 10000 }, async t => {
  const one = await server();
  const listeners = [];
  t.after(() => { listeners.forEach(l => l.stop.abort()); one.stop(); });
  const ann = await one.post('create', { name: 'Ann' });
  const first = one.listen(ann);
  listeners.push(first);
  await until(() => first.state);
  const second = one.listen(ann);
  await until(() => second.state);
  assert.equal(first.state.dropped, false);
  second.stop.abort();
  await until(() => first.state.dropped);
});
