import { randomUUID } from 'node:crypto';
import { GoneError, Room } from './room.js';

const BEAT_MS = 5000; // the page takes a longer silence than SILENT_MS in public/app.js for a dead connection

// Handles every /api request. Several copies may run at once; the store keeps them in agreement.
export function createApp({ store, dict, shareOrigin = null, streamMs = null, timing }) {
  const watched = new Map(); // code -> { streams, timer, version }

  // Load, apply, save; start over if another copy saved in between.
  async function change(code, fn) {
    code = String(code ?? '').toUpperCase();
    for (let attempt = 0; attempt < 30; attempt++) {
      const before = await store.load(code);
      if (!before) throw new GoneError("That room doesn't exist.");
      const { version, data } = JSON.parse(before);
      const room = new Room(data, dict, timing);
      const original = JSON.stringify(data);
      room.advance(Date.now());
      const result = fn?.(room, Date.now());
      room.advance(Date.now());
      if (JSON.stringify(data) === original && !room.notices.length) return { result, version, data };
      if (await commit(code, version, room)) return { result, version: version + 1, data };
      await new Promise(r => setTimeout(r, 5 + Math.random() * 25));
    }
    throw new Error('The room is busy. Try again.');
  }

  function commit(code, version, room) {
    const saved = JSON.stringify({ version: version + 1, data: room.data });
    return store.save(code, version, saved, JSON.stringify({ version: version + 1, data: room.data, notices: room.notices }));
  }

  const write = (s, event, body) => s.res.write(`event: ${event}\ndata: ${JSON.stringify(body)}\n\n`);

  function show(code, { version, data, notices = [] }) {
    const watch = watched.get(code);
    if (!watch) return;
    if (version > watch.version) {
      watch.version = version;
      watch.room = new Room(data, dict, timing);
      for (const s of watch.streams) write(s, 'state', { ...watch.room.view(s.playerId), shareOrigin });
      schedule(code, watch);
    }
    for (const { to, ...notice } of notices) for (const s of watch.streams) if (!to || to === s.playerId) write(s, 'notice', notice);
  }

  function schedule(code, watch) {
    clearTimeout(watch.timer);
    const due = watch.room.nextDue();
    if (due == null) return;
    watch.timer = setTimeout(async () => {
      try { await change(code); } catch (e) { console.error('tick:', e.message); }
      // Another copy may have done the work, or the save may have failed; look again shortly either way.
      if (watched.get(code) === watch && watch.room.nextDue() === due) watch.timer = setTimeout(() => schedule(code, watch), 200);
    }, Math.max(0, due - Date.now()) + 2);
  }

  async function openStream(req, res, url) {
    const code = String(url.searchParams.get('code')).toUpperCase();
    const token = url.searchParams.get('token');
    const id = randomUUID();
    const ended = new Promise(done => res.once('close', done)); // may happen before we finish opening
    let watch = watched.get(code);
    if (!watch) {
      watched.set(code, watch = { users: 0, streams: new Set(), timer: null, version: 0 });
      watch.ready = store.subscribe(code, message => show(code, JSON.parse(message)));
    }
    watch.users++; // counted before any waiting, so someone else leaving can't close it under us
    const stream = { res, playerId: null };
    const forget = async () => {
      watch.streams.delete(stream);
      if (--watch.users) return;
      clearTimeout(watch.timer);
      watched.delete(code);
      await store.unsubscribe(code);
    };
    let latest;
    try {
      await watch.ready;
      latest = await change(code, (room, now) => {
        const player = room.playerByToken(token);
        stream.playerId = player.id;
        room.opened(player, id, now);
      });
    } catch (e) { await forget(); throw e; }

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    res.write('retry: 300\n\n');
    watch.streams.add(stream);
    write(stream, 'hello', { stream: id });
    if (latest.version > watch.version) show(code, latest);
    else write(stream, 'state', { ...watch.room.view(stream.playerId), shareOrigin });

    const beat = setInterval(() => write(stream, 'beat', {}), BEAT_MS);
    const limit = streamMs && setTimeout(() => { // the page reconnects by itself
      clearInterval(beat);
      watch.streams.delete(stream); // a slow connection takes a while to close, and writing to it after this would throw
      res.end();
    }, streamMs);
    await ended;
    clearInterval(beat);
    clearTimeout(limit);
    try { await change(code, (room, now) => room.closed(room.playerByToken(token), id, now)); }
    catch (e) { if (!(e instanceof GoneError)) console.error('close:', e.message); }
    await forget();
  }

  const seat = (code, player) => ({ code, token: player.token });

  const api = {
    async create({ name }) {
      for (;;) {
        const code = Array.from({ length: 4 }, () => 'BCDFGHJKLMNPQRSTVWXZ'[Math.floor(Math.random() * 20)]).join('');
        const room = Room.create(code, dict, timing);
        const player = room.addPlayer(name, Date.now());
        if (await commit(code, 0, room)) return seat(code, player);
      }
    },
    async join({ code, name }) {
      const { result, data } = await change(code, (room, now) => room.addPlayer(name, now));
      return seat(data.code, result);
    },
    async act({ code, token, type, ...body }) {
      await change(code, (room, now) => {
        const player = room.playerByToken(token);
        if (type === 'start') room.start(player, now);
        else if (type === 'addBot') room.addBot(player, body.level, now);
        else if (type === 'removeBot') room.removeBot(player, body.botId);
        else if (type === 'flip') room.flip(player, body.tileId, now);
        else if (type === 'claim') room.claim(player, body.words, { at: body.at, spoken: !!body.spoken }, now);
        else if (type === 'speechStart') room.speechStarted(player, body.at, now);
        else if (type === 'speechEnd') room.speechEnded(player);
        else if (type === 'resume') room.resume(now);
        else if (type === 'lobby') room.backToLobby(player);
        else if (type === 'leave') room.closed(player, body.stream, now);
      });
      return {};
    },
  };

  return async function handle(req, res) {
    try {
      const url = new URL(req.url, 'http://x');
      const name = url.pathname.replace('/api/', '');
      if (req.method === 'GET' && name === 'time') return json(res, 200, { now: Date.now() });
      if (req.method === 'GET' && name === 'events') return await openStream(req, res, url);
      if (req.method !== 'POST' || !Object.hasOwn(api, name)) return json(res, 404, { error: 'Not found.' });
      json(res, 200, await api[name](await readJson(req)));
    } catch (e) {
      if (!res.headersSent) json(res, e instanceof GoneError ? 404 : 400, { error: e.message });
      else res.end();
    }
  };
}

async function readJson(req) {
  let body = req.body; // some hosts read it for us
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) return body;
  if (body == null) {
    body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 10000) throw new Error('Request too large.');
    }
  }
  return JSON.parse(String(body) || '{}');
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
