import { randomUUID } from 'node:crypto';
import { BOTS, bestWord, buildable, thinkTime } from './bot.js';
import { judge, newBag, points, scatter, score } from './rules.js';

export const MAX_PLAYERS = 6;
export const TIMING = {
  turnMs: 15000, awayTurnMs: 3000, botTurnMs: 2500, finalMs: 60000,
  graceMs: 250,        // lets a claim that was made earlier but travelled slower catch up
  speechWaitMs: 4000,  // how long to wait on someone who started speaking first
  awayMs: 5000,        // a dropped connection this short goes unnoticed
  leaveMs: 15000,      // how long an absent player keeps a lobby seat
};
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export class GoneError extends Error {}

// Holds no timers: call advance(now) to apply whatever has come due, and nextDue() to learn when to call again.
// Everything in `data` is plain JSON so a room can be stored and picked up by another server.
export class Room {
  constructor(data, dict, timing = TIMING) {
    this.data = data;
    this.dict = dict;
    this.timing = timing;
    this.notices = []; // { to: playerId or null for everyone, kind, text }
  }

  static create(code, dict, timing) {
    return new Room({ code, players: [], ...freshGame() }, dict, timing);
  }

  get host() {
    const people = this.data.players.filter(p => !p.bot);
    return people.find(p => p.connected) ?? people[0];
  }
  get current() { return this.data.players[this.data.turn]; }
  get loose() { return this.data.tiles.filter(t => t.up && !t.wordId); }

  playerByToken(token) {
    const player = this.data.players.find(p => p.token === token);
    if (!player) throw new GoneError("You're not in that room.");
    return player;
  }

  addPlayer(name, now) {
    name = String(name ?? '').trim().slice(0, 14);
    if (!name) throw new Error('Enter a name first.');
    if (this.#nameTaken(name)) throw new Error('Someone in this room has that name.');
    return this.#seat(name, now);
  }

  #seat(name, now) {
    const { players, phase } = this.data;
    if (phase !== 'lobby') throw new Error('That game has already started.');
    if (players.length >= MAX_PLAYERS) throw new Error('That room is full.');
    const color = [0, 1, 2, 3, 4, 5].find(c => !players.some(p => p.color === c));
    const player = { id: randomUUID().slice(0, 8), token: randomUUID(), name, color, connected: true, awaySince: now, stream: null };
    players.push(player);
    return player;
  }

  #nameTaken(name) { return this.data.players.some(p => p.name.toLowerCase() === name.toLowerCase()); }

  // A bot is a player that is always connected; advance() makes its moves.
  addBot(player, level, now) {
    if (player !== this.host) throw new Error('Only the host can add bots.');
    if (!Object.hasOwn(BOTS, level)) throw new Error('Unknown bot.');
    const { name } = BOTS[level];
    let free = name;
    for (let n = 2; this.#nameTaken(free); n++) free = `${name} ${n}`;
    Object.assign(this.#seat(free, now), { bot: level, awaySince: null, target: null });
  }

  removeBot(player, botId) {
    if (player !== this.host || this.data.phase !== 'lobby') return;
    this.data.players = this.data.players.filter(p => !p.bot || p.id !== botId);
  }

  opened(player, stream, now) {
    const wasAway = !player.connected;
    Object.assign(player, { stream, connected: true, awaySince: null });
    if (wasAway && this.data.phase === 'playing' && !this.data.paused && this.current === player) this.#startTurn(now);
  }

  // `stream` names the connection that ended, so a stale one can't mark a returning player as gone.
  closed(player, stream, now) {
    if (player.stream !== stream || player.awaySince) return;
    player.awaySince = now;
  }

  start(player, now) {
    if (player !== this.host) throw new Error('Only the host can start.');
    if (this.#open) return;
    if (this.data.players.filter(p => p.connected).length < 2) throw new Error('You need at least 2 players.');
    Object.assign(this.data, freshGame());
    const spots = scatter(98);
    this.data.tiles = newBag().map((letter, id) => ({ id, letter, up: false, wordId: null, ...spots[id] }));
    this.data.phase = 'playing';
    for (const p of this.data.players) if (p.bot) p.target = null;
    this.data.turn = Math.floor(Math.random() * this.data.players.length);
    this.#startTurn(now);
  }

  backToLobby(player) {
    if (this.data.phase !== 'over' || player !== this.host) return;
    Object.assign(this.data, freshGame());
    this.data.players = this.data.players.filter(p => p.connected);
  }

  // With nobody left the game stops at the moment the last person went, and waits for someone to resume it.
  #pauseIfEmpty(now) {
    const people = this.data.players.filter(p => !p.bot);
    if (!this.#running || !people.every(p => p.awaySince && now >= p.awaySince + this.timing.awayMs)) return;
    this.data.paused = Math.max(...people.map(p => p.awaySince));
    this.data.speaking = {};
  }

  resume(now) {
    const d = this.data;
    if (!d.paused) return;
    const gap = now - d.paused;
    d.paused = null;
    d.deadline += gap;
    for (const p of d.players) if (p.target) p.target.at += gap;
    for (const claim of d.queue) { claim.at += gap; claim.readyAt += gap; }
  }

  flip(player, tileId, now) {
    if (this.data.phase !== 'playing' || this.data.paused || player !== this.current) return;
    const tile = this.data.tiles.find(t => t.id === tileId && !t.up);
    if (tile) this.#turnUp(tile, now);
  }

  #startTurn(now) {
    const { bot, connected } = this.current;
    this.data.deadline = now + (bot ? this.timing.botTurnMs : connected ? this.timing.turnMs : this.timing.awayTurnMs);
  }

  #turnUp(tile, now) {
    tile.up = true;
    this.data.turn = (this.data.turn + 1) % this.data.players.length;
    if (this.data.tiles.every(t => t.up)) {
      this.data.phase = 'final';
      this.data.deadline = now + this.timing.finalMs;
    } else this.#startTurn(now);
    this.#planBots(now);
  }

  // Runs whenever the letters or words change. A bot keeps its target until someone makes it impossible.
  #planBots(now) {
    const { players, words } = this.data;
    const loose = this.loose.map(t => t.letter);
    const idle = players.filter(p => p.bot && !(p.target && judge(p.target.word, p.id, words, loose, this.dict).ok));
    if (!idle.length) return;
    const longest = Math.max(...idle.map(p => BOTS[p.bot].maxLetters));
    const options = buildable(words, loose, longest, this.dict);
    for (const p of idle) {
      const word = bestWord(options, BOTS[p.bot], p.id, words, loose, this.dict);
      p.target = word && { word, at: now + thinkTime(BOTS[p.bot]) };
    }
  }

  // Bots claim through the same queue as people, so the earlier call wins either way.
  #callBotWords(now) {
    for (const p of this.data.players) {
      if (!p.target || now < p.target.at) continue;
      const { word, at } = p.target;
      p.target = null;
      if (this.data.phase === 'final' && at >= this.data.deadline) continue;
      this.data.queue.push({ playerId: p.id, words: [word], at, readyAt: at + this.timing.graceMs });
    }
  }

  get #open() { return this.data.phase === 'playing' || this.data.phase === 'final'; }
  get #running() { return this.#open && !this.data.paused; }
  #timeUp(now) { return this.data.phase === 'final' && now >= this.data.deadline; }

  // The moment someone began making a sound, before we know which word it was.
  speechStarted(player, at, now) {
    if (this.#running && !this.#timeUp(now)) this.data.speaking[player.id] = clamp(Number(at) || now, now - 1000, now);
  }

  speechEnded(player) { delete this.data.speaking[player.id]; }

  // Typed words count from when Enter was pressed, spoken ones from when the sound began.
  // `candidates` is ordered best guess first.
  claim(player, candidates, { at, spoken = false }, now) {
    const { speaking, queue } = this.data;
    if (!this.#running || (this.#timeUp(now) && !(spoken && speaking[player.id]))) return;
    const words = [...new Set((Array.isArray(candidates) ? candidates : []).slice(0, 40)
      .map(w => String(w).toUpperCase().replace(/[^A-Z]/g, '')).filter(w => w && w.length <= 15))].slice(0, spoken ? 40 : 1);
    const claimed = clamp(Number(at) || now, now - (spoken ? this.timing.speechWaitMs : 1000), now);
    const saidAt = spoken ? speaking[player.id] ?? claimed : claimed;
    if (spoken) delete speaking[player.id];
    if (words.length) queue.push({ playerId: player.id, words, at: saidAt, readyAt: now + this.timing.graceMs });
  }

  #claimReadyAt(claim) {
    const earlier = Object.values(this.data.speaking).filter(at => at < claim.at).map(at => at + this.timing.speechWaitMs);
    return Math.max(claim.readyAt, ...earlier);
  }

  #firstClaim() { return this.data.queue.sort((a, b) => a.at - b.at)[0]; }

  advance(now) {
    const d = this.data;
    this.#pauseIfEmpty(now);
    for (const p of [...d.players]) {
      if (!p.awaySince) continue;
      if (p.connected && now >= p.awaySince + this.timing.awayMs) {
        p.connected = false;
        delete d.speaking[p.id];
        if (d.phase === 'playing' && !d.paused && this.current === p) this.#startTurn(now);
      }
      if (d.phase === 'lobby' && now >= p.awaySince + this.timing.leaveMs) d.players.splice(d.players.indexOf(p), 1);
    }
    if (!this.#running) return;
    for (const [id, at] of Object.entries(d.speaking)) if (now >= at + this.timing.speechWaitMs) delete d.speaking[id];
    this.#callBotWords(now);
    for (let claim; (claim = this.#firstClaim()) && now >= this.#claimReadyAt(claim);) {
      d.queue.shift();
      this.#resolve(claim, now);
    }
    if (d.phase === 'playing' && now >= d.deadline) {
      const down = d.tiles.filter(t => !t.up);
      this.#turnUp(down[Math.floor(Math.random() * down.length)], now);
    }
    // Settle anything said before time ran out.
    if (this.#timeUp(now) && !d.queue.length && !Object.keys(d.speaking).length) Object.assign(d, { phase: 'over', deadline: null });
  }

  nextDue() {
    const d = this.data;
    const times = [];
    if (this.#running) {
      times.push(...Object.values(d.speaking).map(at => at + this.timing.speechWaitMs));
      if (!(d.phase === 'final' && (d.queue.length || times.length))) times.push(d.deadline);
      if (d.queue.length) times.push(this.#claimReadyAt(this.#firstClaim()));
      for (const p of d.players) if (p.target) times.push(p.target.at);
    }
    for (const p of d.players) {
      if (p.awaySince && p.connected) times.push(p.awaySince + this.timing.awayMs);
      if (p.awaySince && d.phase === 'lobby') times.push(p.awaySince + this.timing.leaveMs);
    }
    return times.length ? Math.min(...times) : null;
  }

  #resolve({ playerId, words, at }, now) {
    const { players, lastWin } = this.data;
    const player = players.find(p => p.id === playerId);
    if (!player) return;
    let refusal;
    for (const word of words) {
      const verdict = judge(word, playerId, this.data.words, this.loose.map(t => t.letter), this.dict);
      if (verdict.ok) return this.#award(player, word, verdict.uses, at, now);
      if (!refusal || word.length > refusal.word.length) refusal = { word, reason: verdict.reason };
    }
    if (lastWin && lastWin.playerId !== playerId && words.includes(lastWin.word) && at - lastWin.at < 3000) {
      const gap = Math.max(0, (at - lastWin.at) / 1000).toFixed(2);
      const winner = players.find(p => p.id === lastWin.playerId);
      this.notices.push({ to: null, kind: 'close', text: `${winner.name} beat ${player.name} to ${lastWin.word} by ${gap}s` });
    } else this.notices.push({ to: playerId, kind: 'refused', text: refusal.reason });
  }

  #award(player, word, uses, at, now) {
    const d = this.data;
    const id = d.nextWordId++;
    const usedIds = uses.map(w => w.id);
    const pool = [...d.tiles.filter(t => usedIds.includes(t.wordId)), ...this.loose];
    const tiles = [...word].map(letter => pool.splice(pool.findIndex(t => t.letter === letter), 1)[0]);
    for (const t of tiles) t.wordId = id;
    d.words = d.words.filter(w => !usedIds.includes(w.id));
    d.words.push({ id, text: word, owner: player.id, tiles: tiles.map(t => t.id) });
    d.lastWin = { playerId: player.id, word, at };
    const from = uses.map(w => `${w.owner === player.id ? 'their own' : `${d.players.find(p => p.id === w.owner).name}'s`} ${w.text}`).join(' and ');
    this.notices.push({ to: null, kind: 'win', text: from ? `${player.name} turned ${from} into ${word}` : `${player.name} got ${word}` });
    this.#planBots(now);
  }

  view(playerId) {
    const d = this.data;
    return {
      code: d.code, phase: d.phase, you: playerId, hostId: this.host?.id,
      dropped: !!d.players.find(p => p.id === playerId)?.awaySince, // seen only by a page whose twin in another tab was closed
      turnId: d.phase === 'playing' ? this.current?.id : null, deadline: d.deadline, paused: !!d.paused,
      players: d.players.map(p => ({
        id: p.id, name: p.name, color: p.color, connected: p.connected, bot: p.bot,
        score: d.words.filter(w => w.owner === p.id).reduce((n, w) => n + score(w.text), 0),
      })),
      words: d.words,
      tiles: d.tiles.map(t => ({ id: t.id, x: t.x, y: t.y, r: t.r, ...(t.up && { letter: t.letter, points: points(t.letter) }) })),
    };
  }
}

const freshGame = () => ({ phase: 'lobby', tiles: [], words: [], turn: 0, deadline: null, paused: null, queue: [], speaking: {}, lastWin: null, nextWordId: 1 });
