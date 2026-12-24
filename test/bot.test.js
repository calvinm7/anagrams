import test from 'node:test';
import assert from 'node:assert/strict';
import { BOTS, bestWord, buildable } from '../src/bot.js';
import { Dictionary, loadDictionary } from '../src/dictionary.js';
import { Room, TIMING } from '../src/room.js';
import { judge } from '../src/rules.js';

const dict = loadDictionary(new URL('../data', import.meta.url).pathname);
const small = new Dictionary(['RID', 'RIDE', 'SIRED', 'CAT', 'NIP', 'CATNIPS', 'EAT', 'ZEA'], {}, ['RID', 'RIDE', 'CAT', 'NIP', 'EAT']);
const w = (text, owner = 'b', id = text) => ({ id, text, owner });
const T = 1e12;

function lobby(levels, words = small) {
  const room = Room.create('TEST', words);
  const ann = room.addPlayer('Ann', T);
  room.opened(ann, 's', T);
  for (const level of levels) room.addBot(ann, level, T);
  return { room, ann, bots: room.data.players.filter(p => p.bot) };
}
// Face-up letters, plus one tile still face down for someone to flip.
function playing(levels, letters, words) {
  const g = lobby(levels, words);
  g.room.start(g.ann, T);
  g.room.data.turn = 0;
  g.room.data.tiles = [...letters].map((letter, id) => ({ id, letter, up: id < letters.length - 1, wordId: null, x: 0, y: 0, r: 0 }));
  return g;
}

test('the search finds exactly what the rules allow', () => {
  const existing = [w('CAT'), w('NIP'), w('RIDE', 'a')], loose = [...'SQU'];
  const words = [...small.definitions.keys()];
  const legal = list => list.filter(x => judge(x, 'a', existing, loose, small).ok).sort();
  assert.deepEqual(legal(buildable(existing, loose, 15, small)), legal(words));
  assert.ok(legal(words).includes('CATNIPS'));

  const real = [w('RIDE'), w('TON', 'a'), w('CAR')], tiles = [...'SBEA'];
  const slow = [...dict.definitions.keys()].filter(x => judge(x, 'a', real, tiles, dict).ok).sort();
  const fast = buildable(real, tiles, 15, dict).filter(x => judge(x, 'a', real, tiles, dict).ok).sort();
  assert.ok(slow.length > 20);
  assert.deepEqual(fast, slow);
});

test('bots go for the biggest gain within the words they know', () => {
  const existing = [w('RIDE')], loose = [...'SEAT'];
  const pick = level => bestWord(buildable(existing, loose, 15, small), BOTS[level], 'a', existing, loose, small);
  assert.equal(pick('superhuman'), 'SIRED');
  assert.equal(pick('easy'), 'EAT');
  const obscure = level => bestWord(['ZEA'], BOTS[level], 'a', [], [...'ZEA'], small);
  assert.equal(obscure('easy'), null);
  assert.equal(obscure('medium'), null);
  assert.equal(obscure('hard'), 'ZEA');
});

test('only the host adds and removes bots, only in the lobby, up to a full room', () => {
  const { room, ann, bots } = lobby(['superhuman', 'superhuman']);
  assert.deepEqual(bots.map(b => b.name), ['Superhuman bot', 'Superhuman bot 2']);
  const bo = room.addPlayer('Bo', T);
  assert.throws(() => room.addBot(bo, 'easy', T), /host/);
  assert.throws(() => room.addBot(ann, 'constructor', T), /Unknown/);
  room.addBot(ann, 'easy', T);
  room.addBot(ann, 'easy', T);
  assert.throws(() => room.addBot(ann, 'easy', T), /full/);
  room.removeBot(bo, bots[0].id);
  room.removeBot(ann, bo.id);
  assert.equal(room.data.players.length, 6);
  room.removeBot(ann, bots[0].id);
  assert.equal(room.data.players.length, 5);
  room.start(ann, T);
  assert.throws(() => room.addBot(ann, 'easy', T), /started/);
});

test('a bot never becomes host', () => {
  const { room, ann, bots } = lobby(['easy']);
  room.closed(ann, 's', T);
  room.advance(T + TIMING.awayMs);
  room.advance(T + TIMING.leaveMs);
  assert.deepEqual(room.data.players, bots);
  assert.equal(room.host, undefined);
  const bo = room.addPlayer('Bo', T);
  assert.equal(room.host, bo);
});

test('a bot calls a word after its thinking time, and flips on its turn', () => {
  for (const level of Object.keys(BOTS)) {
    const { room, ann, bots: [bot] } = playing([level], 'EATDQ');
    room.flip(ann, 4, T);
    const [least, most] = BOTS[level].thinkMs;
    assert.equal(bot.target.word, 'EAT');
    assert.ok(bot.target.at >= T + least && bot.target.at <= T + most);
    room.advance(bot.target.at + TIMING.graceMs);
    assert.equal(room.data.words[0].owner, bot.id);
  }
  const { room, ann, bots: [bot] } = playing(['easy'], 'QQQQ');
  room.data.tiles.push({ ...room.data.tiles[0], id: 4, up: false });
  room.flip(ann, 3, T);
  assert.equal(room.current, bot);
  room.advance(T + TIMING.botTurnMs);
  assert.ok(room.data.tiles[4].up);
});

test('a person who calls the word first gets it', () => {
  const { room, ann, bots: [bot] } = playing(['superhuman'], 'EATQ');
  room.flip(ann, 3, T);
  const { at } = bot.target;
  room.advance(at);
  room.claim(ann, ['EAT'], { at: at - 1 }, at + 50);
  room.advance(at + 50 + TIMING.graceMs);
  assert.equal(room.data.words[0].owner, ann.id);
});

test('the page is told which players are bots, but not what they are about to say', () => {
  const { room, ann } = playing(['easy'], 'EATQ');
  room.flip(ann, 3, T);
  const view = room.view(ann.id);
  assert.deepEqual(view.players.map(p => p.bot), [undefined, 'easy']);
  assert.equal('target' in view.players[1], false);
});

test('a whole game with every kind of bot finishes', () => {
  const { room, ann } = lobby(['easy', 'medium', 'hard', 'superhuman'], dict);
  room.start(ann, T);
  let now = T;
  for (let steps = 0; room.data.phase !== 'over' && steps < 3000; steps++) {
    now = Math.max(now, room.nextDue());
    room.advance(now);
    room.data = JSON.parse(JSON.stringify(room.data));
  }
  assert.equal(room.data.phase, 'over');
  const used = room.data.words.flatMap(x => x.tiles);
  assert.equal(new Set(used).size, used.length);
});

test('the game pauses when the last person leaves and carries on where it stopped', () => {
  const { room, ann, bots: [bot] } = playing(['easy'], 'EATQQ');
  room.data.tiles.push({ ...room.data.tiles[0], id: 5, up: false });
  room.flip(ann, 4, T);
  const target = { ...bot.target }, { deadline } = room.data;
  room.closed(ann, 's', T + 1000);
  const back = T + 3600000;
  room.advance(back);
  room.opened(ann, 's2', back);
  room.advance(back);
  assert.equal(room.view(ann.id).paused, true);
  assert.equal(room.nextDue(), null);
  room.claim(ann, ['EAT'], { at: back }, back);
  room.advance(back + 60000);
  assert.equal(room.data.words.length + room.data.queue.length, 0);
  assert.equal(room.data.tiles[5].up, false);

  room.resume(back + 60000);
  const gap = back + 60000 - (T + 1000);
  assert.equal(room.data.deadline, deadline + gap);
  assert.deepEqual(bot.target, { word: 'EAT', at: target.at + gap });
  room.advance(bot.target.at + TIMING.graceMs);
  assert.equal(room.data.words[0].owner, bot.id);
});

test('a short drop does not pause, nor does one person leaving others', () => {
  const { room, ann } = lobby(['easy']);
  const bo = room.addPlayer('Bo', T);
  room.opened(bo, 'b', T);
  room.start(ann, T);
  room.closed(ann, 's', T);
  room.advance(T + TIMING.awayMs + 1);
  assert.equal(room.view(bo.id).paused, false);
  room.closed(bo, 'b', T + 6000);
  room.advance(T + 6000 + TIMING.awayMs - 1);
  room.opened(bo, 'b2', T + 6000 + TIMING.awayMs - 1);
  assert.equal(room.view(bo.id).paused, false);
  room.closed(bo, 'b2', T + 20000);
  room.advance(T + 20000 + TIMING.awayMs);
  assert.equal(room.data.paused, T + 20000);
});

test('bots only play words most people know', () => {
  const loose = [...'QUODLOIDSICEDUITOPA'];
  const words = buildable([], loose, 15, dict);
  assert.ok(words.includes('CLOUD'));
  for (const w of ['QUOD', 'LOID', 'SICE', 'DUIT', 'OPA']) assert.ok(!words.includes(w), w);
  assert.deepEqual(words.filter(w => !dict.isKnown(w)), []);
});
