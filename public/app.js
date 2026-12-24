const $ = id => document.getElementById(id);
const COLORS = ['#e8b04b', '#6fb7c9', '#d9785f', '#8fbf72', '#b796d6', '#e59ab5'];
let roomInUrl = location.pathname.match(/^\/r\/([A-Za-z]{4})$/)?.[1].toUpperCase();
let me = null, state = null, clockOffset = 0, stream = null, newsTimer;
const touch = matchMedia('(pointer: coarse)'); // phones and tablets
const sideways = matchMedia('(orientation: landscape) and (max-height: 500px)');

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const store = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} },
};
const serverNow = () => Date.now() + clockOffset;

async function post(path, body) {
  let res, data;
  try {
    res = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    data = await res.json();
  } catch { throw new Error("Couldn't reach the game. Try again."); }
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}
const act = (type, extra) => post('act', { ...me, type, ...extra });
const quietAct = (type, extra) => act(type, extra).catch(e => news({ kind: 'refused', text: e.message }));

// Keep the sample with the quickest round trip; it has the least error.
async function syncClock() {
  let best = Infinity;
  for (let i = 0; i < 6; i++) {
    try {
      const sent = Date.now();
      const { now } = await (await fetch('/api/time')).json();
      const trip = Date.now() - sent;
      if (trip < best) { best = trip; clockOffset = now + trip / 2 - Date.now(); }
    } catch {}
  }
}

function avatar(player) {
  const wrap = el('span');
  wrap.innerHTML = '<svg class="avatar" viewBox="0 0 38 38" aria-hidden="true"><path d="M19 8.5a6 6 0 1 1 0 12 6 6 0 0 1 0-12Zm0 14c6 0 10 3 11 7.200A15 15 0 0 1 8 29.700c1-4.200 5-7.200 11-7.200Z"/></svg>';
  const svg = wrap.firstChild;
  svg.style.setProperty('--c', COLORS[player.color]);
  return svg;
}

function show(id) { for (const s of ['home', 'lobby', 'game']) $(s).hidden = s !== id; }

// ---------- rules ----------
$('rulesOpen').onclick = () => $('rules').showModal();
$('rules').onclick = e => { if (e.target === $('rules')) $('rules').close(); }; // the backdrop counts as the dialog
$('rules').onclose = focusWord;

// ---------- home ----------
function showHome(error = '') {
  show('home');
  $('codeForm').hidden = !!roomInUrl;
  $('homeGo').textContent = roomInUrl ? `Join room ${roomInUrl}` : 'Create a room';
  $('homeError').textContent = error;
  $('name').focus();
}
$('homeForm').onsubmit = async e => {
  e.preventDefault();
  $('homeError').textContent = '';
  $('homeGo').disabled = true; // a second press would open a second room
  const name = $('name').value;
  try {
    const joined = roomInUrl ? await post('join', { code: roomInUrl, name }) : await post('create', { name });
    store.set('seat:' + joined.code, joined.token);
    history.replaceState(null, '', '/r/' + joined.code);
    connect(joined);
  } catch (err) {
    if (err.status === 404) { roomInUrl = null; history.replaceState(null, '', '/'); showHome(err.message); }
    else $('homeError').textContent = err.message;
  }
  $('homeGo').disabled = false;
};
$('codeForm').onsubmit = e => { e.preventDefault(); location.href = '/r/' + encodeURIComponent($('code').value.trim()); };

// ---------- connection ----------
function connect(seat) {
  me = seat;
  syncClock();
  watch();
}

// A connection can die without the browser noticing, for example when a phone sleeps or changes networks.
const SILENT_MS = 12000; // the server sends something every 5 seconds
let streamId = null, offlineTimer, silentTimer, heardAt = 0;
const lost = () => offlineTimer ??= setTimeout(() => $('offline').hidden = false, 2500); // brief drops are normal
const reconnect = () => { lost(); watch(); };
const alive = () => { heardAt = Date.now(); clearTimeout(silentTimer); silentTimer = setTimeout(reconnect, SILENT_MS); };
const hangUp = () => { clearTimeout(silentTimer); stream.close(); };
addEventListener('online', () => { if (me && !idle) reconnect(); });
// Timers stop while a phone sleeps, so check as soon as it wakes.
addEventListener('visibilitychange', () => { if (!document.hidden && me && !idle && Date.now() - heardAt > SILENT_MS) reconnect(); });

function watch() {
  stream?.close(); // two open streams would take turns drawing their own room
  alive();
  const mine = stream = new EventSource(`/api/events?code=${me.code}&token=${me.token}`);
  stream.addEventListener('hello', e => {
    streamId = JSON.parse(e.data).stream;
    clearTimeout(offlineTimer);
    offlineTimer = null;
    $('offline').hidden = true;
  });
  stream.addEventListener('state', e => {
    state = JSON.parse(e.data);
    render();
    if (state.dropped) reconnect(); // another tab with this seat was closed; this one is still here
  });
  stream.addEventListener('notice', e => news(JSON.parse(e.data)));
  for (const type of ['hello', 'state', 'notice', 'beat']) stream.addEventListener(type, () => { if (stream === mine) alive(); });
  stream.onerror = async () => {
    lost();
    if (mine.readyState !== EventSource.CLOSED) return;
    try { await act('check'); } catch (e) {
      if (e.status === 404) {
        hangUp();
        store.set('seat:' + me.code, null);
        me = null;
        if (state) location.href = '/'; else showHome();
        return;
      }
    }
    setTimeout(() => { if (stream === mine) watch(); }, 1500);
  };
}
addEventListener('pagehide', () => {
  if (me && streamId) navigator.sendBeacon('/api/act', new Blob([JSON.stringify({ ...me, type: 'leave', stream: streamId })], { type: 'application/json' }));
});
addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

function news({ kind, text }) {
  if (kind === 'refused' && voice.heard) { text = `Heard "${voice.heard}". ${text}`; voice.heard = ''; }
  $('news').textContent = text;
  $('news').className = `show ${kind}`;
  clearTimeout(newsTimer);
  newsTimer = setTimeout(() => $('news').classList.remove('show'), 3500);
}

// ---------- lobby ----------
function renderLobby() {
  show('lobby');
  const host = state.hostId === state.you;
  $('lobbyTitle').textContent = `Room ${state.code}`;
  $('link').value = `${state.shareOrigin ?? location.origin}/r/${state.code}`;
  $('lobbyPlayers').replaceChildren(...state.players.map(p => {
    const li = el('li', p.connected ? '' : 'away');
    li.append(avatar(p), el('span', '', p.id === state.you ? `${p.name} (you)` : p.name));
    if (host && p.bot) {
      const remove = el('button', 'remove', '×');
      remove.setAttribute('aria-label', `Remove ${p.name}`);
      remove.onclick = () => lobbyAct('removeBot', { botId: p.id });
      li.append(remove);
    }
    return li;
  }));
  if (host && state.players.length < COLORS.length) $('lobbyPlayers').append(emptySeat());
  else $('bots').hidden = true;
  const ready = state.players.filter(p => p.connected).length >= 2;
  $('start').hidden = !host;
  $('start').disabled = !ready;
  const lines = [!ready ? 'Waiting for at least one more player.' : host ? '' : 'Waiting for the host to start.'];
  $('mic').hidden = voice.ready || !!voice.problem();
  lines.push(voice.problem() ?? (voice.ready ? `Your microphone is ready. It only listens while you ${touch.matches ? '' : 'hold space or '}use the mic button.`
    : 'You can type words or say them.'));
  $('lobbyNote').textContent = lines.filter(Boolean).join(' ');
}
const lobbyAct = (type, extra) => act(type, extra).then(() => $('lobbyError').textContent = '', e => $('lobbyError').textContent = e.message);
function emptySeat() {
  const li = el('li'), add = el('button', 'empty', '+');
  add.setAttribute('aria-label', 'Add a bot');
  add.setAttribute('aria-expanded', !$('bots').hidden);
  add.onclick = () => add.setAttribute('aria-expanded', !($('bots').hidden = !$('bots').hidden));
  li.append(add, el('span', 'note', 'Add bot'));
  return li;
}
for (const b of $('bots').children) b.onclick = () => { $('bots').hidden = true; lobbyAct('addBot', { level: b.dataset.level }); };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('link').value); $('copy').textContent = 'Copied'; } catch { $('link').select(); }
  setTimeout(() => $('copy').textContent = 'Copy link', 1500);
};
$('start').onclick = () => lobbyAct('start');
$('mic').onclick = async () => {
  try { await voice.enable(); $('lobbyError').textContent = ''; } catch { $('lobbyError').textContent = MIC_BLOCKED; }
  render();
};
$('again').onclick = () => quietAct('lobby');

// ---------- game ----------
const tileEls = new Map();

function seatHeader(p) {
  const who = el('div', `who${p.id === state.turnId ? ' turn' : ''}${p.connected ? '' : ' away'}`);
  who.style.setProperty('--c', COLORS[p.color]);
  who.append(avatar(p), el('span', 'name', p.id === state.you && !touch.matches ? `${p.name} (you)` : p.name), el('span', 'score', p.score));
  return who;
}

const byScore = () => [...state.players].sort((a, b) => b.score - a.score);
const scoreRows = players => players.map(p => {
  const li = el('li'); li.append(avatar(p), el('span', '', p.name), el('b', '', p.score)); return li;
});

function renderGame() {
  show('game');
  const mine = state.players.find(p => p.id === state.you);
  const seats = state.players.map(p => {
    const rack = el('div', 'rack');
    rack.dataset.owner = p.id;
    if (p === mine) $('me').replaceChildren(seatHeader(p), rack);
    else { const s = el('section', 'seat'); s.append(seatHeader(p), rack); return s; }
  }).filter(Boolean);
  document.body.style.setProperty('--seats', seats.length);
  $('opponents').replaceChildren(...seats);
  placeTiles();

  $('talk').disabled = !!voice.problem();
  $('talk').title = voice.problem() ?? 'Hold to talk, or click once to start and again to stop';
  focusWord();

  const over = state.phase === 'over';
  $('over').hidden = !over;
  if (over) {
    const ranked = byScore();
    const top = ranked.filter(p => p.score === ranked[0].score);
    $('over').querySelector('h2').textContent = top.length > 1 ? `${top.map(p => p.name).join(' and ')} tie` : `${top[0].name} wins`;
    $('over').querySelector('ol').replaceChildren(...scoreRows(ranked));
    $('again').hidden = state.hostId !== state.you;
  }
  tick();
}

const wordsIn = rack => state.words.filter(w => w.owner === rack.dataset.owner);

// Phones only. Words take room from the pile when they would get too small, and give none back, so the pile rarely moves.
let grown = {};
function sizeRows() {
  const { rack: rackFit, grow } = fit();
  const mine = $('me').querySelector('.rack'), theirs = [...document.querySelectorAll('.seat .rack')];
  const width = mine.clientWidth, shortest = document.querySelector('.who').offsetHeight;
  const setGrowth = () => { for (const k of ['me', 'opponents']) document.body.style.setProperty(`--${k}-grown`, `${grown[k]}px`); };
  const area = $('opponents'), room = () => theirs.reduce((n, r) => n + r.clientHeight, 0);
  const key = [innerWidth, innerHeight, state.players.length, state.tiles[0].x].join();
  if (grown.key !== key) { grown = { key, me: 0, opponents: 0 }; setGrowth(); }
  for (const r of theirs) r.parentElement.style.flex = '';
  if (!sideways.matches) {
    const spare = (1 - grow.pileShare) * ($('middle').clientHeight + grown.me + grown.opponents);
    const tall = words => wrapWords(words, width, grow.below, rackFit).height;
    const short = { me: tall(wordsIn(mine)) - mine.clientHeight, opponents: theirs.reduce((n, r) => n + Math.max(shortest, tall(wordsIn(r))), 0) - room() };
    for (const k in short) while (short[k] > 0 && grown.me + grown.opponents + grow.by <= spare) { grown[k] += grow.by; short[k] -= grow.by; }
    setGrowth();
  }
  shareRows(theirs.map(wordsIn), width, room(), shortest, rackFit).forEach((h, i) => { theirs[i].parentElement.style.flex = `0 0 ${h}px`; });
}

// Only recomputed for a new game or window size, or when words take room from the pile, so tiles rarely shift during play.
const fit = () => touch.matches ? FIT.touch : FIT.desktop;
let tableCache = {};
function tableLayout({ width, height }) {
  const key = [touch.matches, width, height, ...state.tiles.map(t => t.x)].join();
  if (tableCache.key !== key) {
    const taken = new Set(touch.matches ? state.words.flatMap(w => w.tiles) : []);
    const tiles = state.tiles.filter(t => !taken.has(t.id)), { size, spots } = spreadTiles(tiles, width, height, fit().pile);
    tableCache = { key, size, spots: [] };
    tiles.forEach((t, i) => { tableCache.spots[t.id] = spots[i]; });
  }
  return tableCache;
}

function placeTiles() {
  if (touch.matches) sizeRows();
  const { pile, rack: rackFit } = fit();
  const mid = $('middle').getBoundingClientRect();
  const { size, spots: table } = tableLayout(mid);
  document.documentElement.style.setProperty('--t', size + 'px');
  const spots = new Map();
  for (const rack of document.querySelectorAll('.rack')) {
    for (const [id, s] of layoutRack(rack.getBoundingClientRect(), wordsIn(rack), rack.dataset.owner === state.you ? rackFit.mine : rackFit.theirs, rackFit)) spots.set(id, s);
  }
  const canFlip = state.turnId === state.you;
  const seen = new Set();
  for (const t of state.tiles) {
    seen.add(t.id);
    let e = tileEls.get(t.id);
    if (!e) {
      e = el('button', 'tile');
      e.type = 'button';
      const faces = el('span', 'faces');
      faces.append(el('span', 'face'), el('span', 'back'));
      e.append(faces);
      e.onclick = () => { if (e.classList.contains('can')) quietAct('flip', { tileId: t.id }); };
      e.style.setProperty('--tone', 0.9 + ((t.id * 37) % 20) / 100);
      e.style.setProperty('--grain', `${(t.id * 53) % 200}px ${(t.id * 91) % 200}px`);
      e.style.transform = `translate(${mid.left + mid.width / 2}px, ${mid.top + mid.height / 2}px) rotate(${t.r * 4}deg)`;
      $('tiles').append(e);
      e.offsetWidth; // start from the middle so the tiles spread out
      tileEls.set(t.id, e);
    }
    const spot = spots.get(t.id) ?? { x: mid.left + table[t.id].x, y: mid.top + table[t.id].y, size: t.letter ? size * pile.raised : size, r: t.r * pile.tilt };
    const face = e.querySelector('.face');
    if (!t.letter) face.textContent = '';
    else if (!face.textContent) face.append(t.letter, el('small', '', t.points));
    const can = canFlip && !t.letter;
    e.classList.toggle('up', !!t.letter);
    e.classList.toggle('can', can);
    e.tabIndex = can ? 0 : -1;
    e.setAttribute('aria-label', t.letter ?? 'Face-down tile');
    const transform = `translate(${spot.x}px, ${spot.y}px) translate(-50%, -50%) rotate(${spot.r}deg) scale(${spot.size / size})`;
    if (e.dataset.at !== transform) {
      e.dataset.at = transform;
      e.style.transform = transform;
      e.classList.add('moving');
      setTimeout(() => e.classList.remove('moving'), 800);
    }
  }
  for (const [id, e] of tileEls) if (!seen.has(id)) { e.remove(); tileEls.delete(id); }
}

function tick() {
  if (!state || $('game').hidden) return;
  const now = serverNow();
  const secs = state.deadline ? Math.max(0, Math.ceil((state.deadline - now) / 1000)) : null;
  const turn = state.players.find(p => p.id === state.turnId);
  $('turn').textContent = state.paused ? 'Paused' : state.phase === 'final' ? `Last words: ${secs}s`
    : state.phase === 'over' ? 'Game over'
    : `${turn?.id === state.you ? `Your turn: ${touch.matches ? 'tap' : 'click'} a tile` : `${turn?.name}'s turn to flip`}${secs != null ? ` (${secs}s)` : ''}`;
  const left = state.tiles.filter(t => !t.letter).length;
  $('left').textContent = `${left} ${left === 1 ? 'tile' : 'tiles'} left`;
}
setInterval(tick, 100);
let resizeTimer;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (state && !$('game').hidden) placeTiles(); }, 120);
});

// Tiles are small under a finger, so a tap anywhere on the pile flips the closest one.
$('middle').onclick = e => {
  if (!touch.matches || state.turnId !== state.you) return;
  const mid = $('middle').getBoundingClientRect(), { spots } = tableLayout(mid);
  const distance = t => Math.hypot(mid.left + spots[t.id].x - e.clientX, mid.top + spots[t.id].y - e.clientY);
  const [closest] = state.tiles.filter(t => !t.letter).sort((a, b) => distance(a) - distance(b));
  if (closest) quietAct('flip', { tileId: closest.id });
};

$('claim').onsubmit = e => {
  e.preventDefault();
  const word = $('word').value.trim();
  $('word').value = '';
  voice.heard = '';
  if (word) act('claim', { words: [word], at: serverNow() }).catch(e => {
    if (!e.status && !$('word').value) $('word').value = word; // it never arrived, so leave it ready to send again
    news({ kind: 'refused', text: e.message });
  });
};

// ---------- built-in keyboard ----------
// The phone's own keyboard would cover half the board, so touch screens get one drawn inside the game.
function typeKey(key) {
  const word = $('word');
  if (key === 'Enter') $('claim').requestSubmit();
  else if (key === 'Backspace') word.value = word.value.slice(0, -1);
  else if (/^[a-z]$/i.test(key) && word.value.length < word.maxLength) word.value += key;
}
function keyButton(key, label = key, cls = '') {
  const b = el('button', cls);
  b.type = 'button';
  b.tabIndex = -1;
  if (key === 'Backspace') {
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5h11v14H9l-6-7 6-7ZM12 9.500l5 5M17 9.500l-5 5"/></svg>';
    b.setAttribute('aria-label', label);
  } else b.textContent = label;
  b.onpointerdown = e => { e.preventDefault(); typeKey(key); }; // sooner than a click, for fast typing
  b.onclick = e => { if (!e.detail) typeKey(key); };
  return b;
}
for (const letters of ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM']) {
  const row = el('div');
  row.append(...[...letters].map(l => keyButton(l)));
  $('keys').append(row);
}
$('keys').lastChild.prepend(keyButton('Enter', 'Enter', 'wide enter'));
$('keys').lastChild.append(keyButton('Backspace', 'Delete', 'wide'));

const TYPING_HINT = $('word').placeholder;
function useInput() {
  document.body.classList.toggle('touch', touch.matches);
  document.body.classList.toggle('sideways', touch.matches && sideways.matches);
  $('word').readOnly = touch.matches; // keeps the phone's keyboard away
  $('word').placeholder = touch.matches ? 'Type a word' : TYPING_HINT;
  if (state) render();
}
touch.onchange = sideways.onchange = useInput;

// ---------- voice ----------
const MIC_BLOCKED = 'Your browser was not allowed to use the microphone.';
const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
const LOUD = 0.02;
const voice = {
  ready: false, holding: false, busy: false, latched: false,
  problem() {
    if (!window.isSecureContext) return 'Voice needs a secure (https) link, but you can type words here.';
    if (!Recognition) return 'Voice only works in Chrome, but you can type words here.';
    return null;
  },
  async enable() {
    const input = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    this.track = input.getAudioTracks()[0];
    this.track.enabled = false;
    this.audio = new AudioContext();
    this.meter = this.audio.createAnalyser();
    this.meter.fftSize = 512;
    this.audio.createMediaStreamSource(input).connect(this.meter);
    this.ready = true;
  },
  show(cls, text) {
    $('talk').className = cls;
    $('talk').querySelector('span').textContent = text;
  },
  async press() {
    if (this.busy || !isLive()) return;
    if (this.problem()) return news({ kind: 'refused', text: this.problem() });
    if (!this.ready) {
      this.busy = true;
      try { await this.enable(); news({ kind: '', text: `Microphone is on. Hold ${touch.matches ? 'the mic button' : 'space'} again and say a word.` }); }
      catch { news({ kind: 'refused', text: `${MIC_BLOCKED} You can still type.` }); }
      this.busy = false;
      return;
    }
    this.holding = this.busy = true;
    this.track.enabled = true;
    this.audio.resume();
    let results = [];
    let failed = null, announced = 0, live = false;
    const rec = this.rec = new Recognition();
    Object.assign(rec, { lang: 'en-US', continuous: true, interimResults: true, maxAlternatives: 10 });
    this.heard = '';
    this.show('warming', 'Wait');
    rec.onaudiostart = () => { live = true; if (this.holding) this.show('live', 'Speak'); };
    rec.onresult = e => {
      // Unfinished guesses are kept too, because the final one doesn't always arrive.
      results = Array.from(e.results, r => Array.from(r, alt => alt.transcript));
      this.heard = results.map(r => r[0].trim()).join(' ');
      news({ kind: '', text: `Hearing "${this.heard}"` });
      if (!this.latched || !e.results[e.results.length - 1].isFinal) return;
      clearTimeout(this.latchTimer);
      if (maybeSpelling(results)) this.latchTimer = setTimeout(() => this.release(), 1500); // more letters may follow
      else this.release();
    };
    rec.onerror = e => { failed = e.error; };
    rec.onend = () => {
      clearTimeout(this.latchTimer);
      this.busy = this.holding = this.latched = false;
      this.track.enabled = false;
      this.show('', 'Talk');
      const heard = wordsHeard(results);
      if (heard.length) quietAct('claim', { words: heard, spoken: true, at: announced || undefined });
      else {
        if (announced) quietAct('speechEnd');
        news({ kind: 'refused', text: failed === 'network' ? 'Speech recognition is offline. You can still type.' : failed === 'not-allowed' || failed === 'service-not-allowed' ? MIC_BLOCKED : "Didn't catch that. Try again." });
      }
    };
    const samples = new Float32Array(this.meter.fftSize);
    const listen = () => {
      if (!this.holding || announced) return;
      this.meter.getFloatTimeDomainData(samples);
      if (live && Math.sqrt(samples.reduce((n, s) => n + s * s, 0) / samples.length) > LOUD) {
        announced = serverNow();
        quietAct('speechStart', { at: announced });
      } else setTimeout(listen, 15);
    };
    try { rec.start(); listen(); } catch { rec.onend(); }
  },
  release() {
    if (!this.holding) return;
    this.holding = this.latched = false;
    clearTimeout(this.latchTimer);
    this.show('warming', 'Checking');
    this.rec.stop();
  },
  // A quick click leaves the mic on until a word is heard, a second click, or a few seconds pass.
  latch() {
    if (!this.holding) return;
    this.latched = true;
    this.latchTimer = setTimeout(() => this.release(), 6000);
  },
};

const QUICK_MS = 350;
let pressedAt = 0;
$('talk').onpointerdown = e => {
  e.preventDefault(); // keep the cursor in the word box
  if (e.button !== 0) return;
  if (voice.latched) return voice.release();
  if (voice.busy) return;
  pressedAt = Date.now();
  voice.press();
};
addEventListener('pointerup', () => {
  if (!pressedAt) return;
  Date.now() - pressedAt < QUICK_MS ? voice.latch() : voice.release();
  pressedAt = 0;
});
addEventListener('pointercancel', () => { if (pressedAt) voice.release(); pressedAt = 0; }); // the phone took over the touch
$('talk').onclick = e => { // keyboard activation only; the pointer is handled above
  if (e.detail) return;
  if (voice.latched) voice.release(); else { voice.press(); voice.latch(); }
};

const isLive = () => !$('game').hidden && !$('rules').open && !state?.paused && ['playing', 'final'].includes(state?.phase);
function focusWord() { if (!touch.matches && isLive() && document.activeElement !== $('word')) $('word').focus(); }
addEventListener('keydown', e => {
  if (e.code === 'Space' && isLive()) { e.preventDefault(); if (!e.repeat) voice.press(); }
  else if (touch.matches && isLive() && !e.metaKey && !e.ctrlKey && e.target.tagName !== 'BUTTON') { // a real keyboard on a tablet
    if (e.key === 'Backspace') e.preventDefault(); // Safari may go back a page
    typeKey(e.key);
  }
});
addEventListener('keyup', e => { if (e.code === 'Space') { if (isLive()) e.preventDefault(); voice.release(); } });
addEventListener('blur', () => voice.release());

// ---------- pausing ----------
// The server pauses a game nobody is connected to. A lobby or finished game left alone disconnects itself,
// because an open connection keeps the server running.
const IDLE_MS = 30 * 60 * 1000;
let idle = false, idleTimer;
function stayAwake() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!state || ['playing', 'final'].includes(state.phase)) return stayAwake();
    idle = true;
    hangUp();
    renderPaused();
  }, IDLE_MS);
}
for (const type of ['pointerdown', 'pointermove', 'keydown']) addEventListener(type, () => { if (!idle) stayAwake(); });
stayAwake();

function renderPaused() {
  const paused = idle || state.paused;
  $('paused').hidden = !paused;
  if (!paused) return;
  $('over').hidden = true;
  $('paused').querySelector('ol').replaceChildren(...(state.phase === 'lobby' ? [] : scoreRows(byScore())));
}
$('paused').querySelector('button').onclick = () => idle ? location.reload() : quietAct('resume');

function render() { state.phase === 'lobby' ? renderLobby() : renderGame(); renderPaused(); }

for (const [i, l] of [...'ANAGRAMS'].entries()) {
  const t = el('i', 'up'); t.append(el('span', 'face', l)); $('home').querySelector('.logo').append(t);
}
useInput();
const saved = roomInUrl && store.get('seat:' + roomInUrl);
if (saved) connect({ code: roomInUrl, token: saved }); else showHome();
