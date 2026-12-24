import test from 'node:test';
import assert from 'node:assert/strict';
import { Dictionary } from '../src/dictionary.js';
import { judge, newBag, scatter, score } from '../src/rules.js';
import fs from 'node:fs';
import vm from 'node:vm';
import { Room, TIMING } from '../src/room.js';

const dict = new Dictionary(`RIDE to sit on [v RIDDEN, RIDES, RODE]
RIDES <ride=v> [v]
RID to free [v RIDS]
RIDER one that rides [n RIDERS]
RIDERS <rider=n> [n]
SIRED <sire=v> [v]
SIRE to beget [v SIRED]
DIRE dreadful [adj]
FIRE to shoot [v FIRES]
RIFLE to search and rob [v RIFLES]
RIFLES <rifle=v> [v]
BLOG to write online [v BLOGS]
BLOGGER one that blogs [n BLOGGERS]
SHOW to cause to be seen [v SHOWS]
SHOWER to bathe in a spray [v SHOWERS]
HAPPY joyful [adj HAPPIER] : HAPPILY [adv]
HAPPILY in a joyful manner [adv]
UNHAPPY not happy [adj]
MOTH an insect [n]
MOTHER a moth parent [n]
CAT a feline [n]
NIP to pinch [v]
CATNIPS plants [n]
CATNIP a plant [n CATNIPS]`.split('\n'), JSON.parse(fs.readFileSync(new URL('../data/root-exceptions.json', import.meta.url))));

const w = (text, owner = 'b', id = text) => ({ id, text, owner });
const play = (word, existing, loose) => judge(word, 'a', existing, [...loose], dict);

test('98 tiles, no blanks', () => { assert.equal(newBag().length, 98); assert.equal(score('RIFLE'), 8); });
test('build from the board', () => assert.ok(play('RID', [], 'DXIR').ok));
test('steal with a new root', () => {
  assert.ok(play('RIFLE', [w('FIRE')], 'LS').ok);
  assert.ok(play('SIRED', [w('RIDE')], 'S').ok);
});
test('same root is refused, even for your own word', () => {
  for (const owner of ['a', 'b']) assert.match(play('RIFLES', [w('RIFLE', owner)], 'S').reason, /same root/);
  for (const [to, from, add] of [['RIDES', 'RIDE', 'S'], ['RIDER', 'RIDE', 'R'], ['RIDERS', 'RIDES', 'R'],
    ['BLOGGER', 'BLOG', 'GER'], ['UNHAPPY', 'HAPPY', 'UN'], ['MOTHER', 'MOTH', '']])
    if (add) assert.equal(play(to, [w(from)], add).ok, false, `${from} -> ${to}`);
});
test('lookalikes with different roots are allowed', () => {
  assert.ok(play('SHOWER', [w('SHOW')], 'ER').ok);
  assert.ok(play('MOTHER', [w('MOTH')], 'ER').ok);
});
test('needs a new tile and all old letters', () => {
  assert.equal(play('DIRE', [w('RIDE')], '').ok, false);
  assert.equal(play('CATNIP', [w('CAT'), w('NIP')], '').ok, false);
  assert.equal(play('RID', [w('RIDE')], 'X').ok, false);
});
test('two words can combine', () => assert.equal(play('CATNIPS', [w('CAT'), w('NIP')], 'S').uses.length, 2));
test('prefers stealing over using the board', () => assert.equal(play('RIFLE', [w('FIRE')], 'RIFLE').uses.length, 1));

const timing = { ...TIMING, graceMs: 30, speechWaitMs: 300, turnMs: 1000, finalMs: 500, awayMs: 100, leaveMs: 200, awayTurnMs: 50 };
const T = 1e12;
function game(letters) {
  const room = Room.create('TEST', dict, timing);
  const [a, b] = ['Ann', 'Bo'].map(n => room.addPlayer(n, T));
  room.opened(a, 'sa', T);
  room.opened(b, 'sb', T);
  room.start(a, T);
  if (letters) room.data.tiles = [...letters].map((letter, id) => ({ id, letter, up: true, wordId: null, x: 0, y: 0, r: 0 }));
  return { room, a, b, owner: () => room.data.words[0]?.owner, last: () => room.notices.at(-1)?.text };
}

test('typing: the earlier claim wins even if it arrives second', () => {
  const g = game('RIDQ');
  g.room.claim(g.b, ['rid'], { at: T + 100 }, T + 100);
  g.room.claim(g.a, ['rid'], { at: T }, T + 110);
  g.room.advance(T + 110);
  assert.equal(g.owner(), undefined);
  g.room.advance(T + 200);
  assert.equal(g.owner(), g.a.id);
  assert.match(g.last(), /Ann beat Bo to RID by 0\.10s/);
});

test('voice: waits for whoever started speaking first, but not forever', () => {
  for (const finishes of [true, false]) {
    const g = game('RIDQ');
    g.room.speechStarted(g.a, T, T);
    g.room.speechStarted(g.b, T + 50, T + 50);
    g.room.claim(g.b, ['rid'], { spoken: true }, T + 100);
    g.room.advance(T + 250);
    assert.equal(g.owner(), undefined);
    assert.equal(g.room.nextDue(), T + 300);
    if (finishes) g.room.claim(g.a, ['read', 'rid'], { spoken: true }, T + 260);
    g.room.advance(T + 320);
    assert.equal(g.owner(), finishes ? g.a.id : g.b.id);
  }
});

test('typing against talking: starting to speak before Enter wins', () => {
  const g = game('RIDQ');
  g.room.speechStarted(g.a, T, T);
  g.room.claim(g.b, ['rid'], { at: T + 50 }, T + 60);
  g.room.claim(g.a, ['rid'], { spoken: true }, T + 200);
  g.room.advance(T + 240);
  assert.equal(g.owner(), g.a.id);
});

test('flips, final round, game over, and hidden letters stay hidden', () => {
  const g = game('RID');
  g.room.data.tiles[2].up = false;
  assert.equal(g.room.view(g.a.id).tiles[2].letter, undefined);
  assert.equal(JSON.stringify(g.room.view(g.a.id)).includes(g.b.token), false);
  g.room.flip(g.room.current === g.a ? g.b : g.a, 2, T);
  assert.equal(g.room.data.tiles[2].up, false);
  g.room.flip(g.room.current, 2, T);
  assert.equal(g.room.data.phase, 'final');
  g.room.claim(g.a, ['RID'], { at: T + 490 }, T + 490);
  g.room.claim(g.b, ['RID'], { at: T + 505 }, T + 505);
  g.room.advance(T + 510);
  assert.equal(g.room.data.phase, 'final');
  g.room.advance(T + 530);
  assert.equal(g.room.data.phase, 'over');
  assert.deepEqual(g.room.view(g.a.id).players.map(p => p.score), [4, 0]);
});

test('a tile flips by itself when the turn runs out', () => {
  const { room } = game();
  const first = room.current;
  room.advance(T + 999);
  assert.equal(room.loose.length, 0);
  room.advance(room.nextDue());
  assert.equal(room.loose.length, 1);
  assert.notEqual(room.current, first);
});

test('short drops go unnoticed; long ones free the seat', () => {
  const room = Room.create('TEST', dict, timing);
  const a = room.addPlayer('Ann', T);
  room.opened(a, 'one', T);
  room.closed(a, 'one', T);
  room.opened(a, 'two', T + 50);
  room.closed(a, 'one', T + 60);
  room.advance(T + 500);
  assert.equal(a.connected, true);
  room.closed(a, 'two', T + 500);
  room.advance(T + 610);
  assert.equal(a.connected, false);
  room.advance(T + 710);
  assert.equal(room.data.players.length, 0);
});

test('a whole game finishes, with every tile accounted for', () => {
  const g = game();
  let now = T, steps = 0;
  while (g.room.data.phase !== 'over' && steps++ < 500) {
    const up = g.room.loose.map(t => t.letter);
    const word = [...dict.definitions.keys()].find(w => judge(w, g.b.id, g.room.data.words, up, dict).ok);
    if (word) g.room.claim(g.b, [word], { at: now }, now);
    now = g.room.nextDue();
    g.room.advance(now);
    g.room.data = JSON.parse(JSON.stringify(g.room.data));
  }
  assert.equal(g.room.data.phase, 'over');
  const used = g.room.data.words.flatMap(w => w.tiles);
  assert.equal(new Set(used).size, used.length);
  for (const w of g.room.data.words) assert.equal(w.tiles.map(i => g.room.data.tiles[i].letter).join(''), w.text);
});

const page = vm.createContext({ Math });
vm.runInContext(fs.readFileSync(new URL('../public/layout.js', import.meta.url), 'utf8'), page);
const FIT = vm.runInContext('FIT', page);

function pilesNeverOverlap(sizes, fit, smallest) {
  for (const [w, h] of sizes) for (let game = 0; game < 8; game++) {
    const tiles = scatter(98).map((s, i) => ({ ...s, id: i }));
    const { size, spots } = page.spreadTiles(tiles, w, h, fit);
    if (!game) console.log(`${w}x${h}: ${size.toFixed(1)}px tiles`);
    assert.ok(size > smallest, `tiles shrank to ${size}`);
    for (let i = 0; i < 98; i++) for (let j = i + 1; j < 98; j++) assert.equal(page.squaresTouch(spots[i], spots[j], size), false);
    assert.ok(spots.every(s => s.x > 0 && s.x < w && s.y > 0 && s.y < h));
  }
}
test('tiles on the table never overlap, at any laptop window size', () =>
  pilesNeverOverlap([[1150, 260], [1380, 420], [1850, 640], [600, 250], [1000, 200]], FIT.desktop.pile, 16));
test('tiles on the table never overlap, at any phone size', () =>
  pilesNeverOverlap([[378, 330], [308, 190], [400, 440], [410, 330], [363, 130]], FIT.touch.pile, 14));

test('every word fits beside its player on a phone', () => {
  const row = { left: 140, top: 10, width: 230, height: 40 };
  let id = 0;
  const words = ['STONE', 'QUIET', 'LID', 'FERAL', 'GOATS', 'JAR'].map(text => ({ tiles: [...text].map(() => id++) }));
  const spots = [...page.layoutRack(row, words, FIT.touch.rack.theirs, FIT.touch.rack).values()];
  assert.equal(spots.length, id);
  assert.ok(spots.every(s => s.x - s.size / 2 >= row.left && s.x + s.size / 2 <= row.left + row.width && s.y - s.size / 2 >= row.top && s.y + s.size / 2 <= row.top + row.height));
});
