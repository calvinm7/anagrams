import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { loadDictionary } from '../src/dictionary.js';
import { judge } from '../src/rules.js';

const dict = loadDictionary(new URL('../data', import.meta.url).pathname);
const from = (olds, word) => {
  const loose = [...word];
  for (const l of olds.join('')) loose.splice(loose.indexOf(l), 1);
  return judge(word, 'a', olds.map((text, id) => ({ id: id + 1, text, owner: 'b' })), loose, dict);
};

test('everyday words are in the list', () => {
  for (const w of 'BOX BOXES TONS RIDES RIDING RIDER SIRED LAMB LAMBS BLOG RIFLES CATS RUNNING JUMPED HOUSES FASTER HAPPIEST PHONES EMAIL PIZZA QUIZ TAXI VIDEO GAMES'.split(' '))
    assert.ok(from([], w).ok, w);
});
test('abbreviations are not words', () => {
  for (const w of ['JPG', 'ETC', 'HTML', 'LBS', 'PDF', 'MISC']) assert.equal(from([], w).ok, false, w);
});
test('words most people do not know are refused', () => {
  for (const w of 'DUIT GUNTER LOID SICE QUOD OPA QAT SUQ CWM AAL ZAX OROIDE PHT ATS GOS SPAKE KINE'.split(' '))
    assert.equal(from([], w).reason, `${w} is too obscure.`);
});
test('words most people know are kept, with their forms', () => {
  for (const w of ('YUM EMU ORB OAT ZEN MODEM SAMBA EMOJI SELFIES RAMEN VAPED MEH COLOURED RECOGNISE EMUS ORBS SCREENINGS TRAVELLED '
    + 'JOKIER DICIEST SMILIES SNOWMEN REDREW BABYSAT OVERPAID DWARVES GEESE').split(' '))
    assert.ok(from([], w).ok, `${w}: ${from([], w).reason}`);
});
test('every word fix is a listed word, given once', () => {
  const fixes = fs.readFileSync(new URL('../data/word-fixes.txt', import.meta.url), 'utf8').split('\n').filter(l => l && l[0] !== '#');
  const words = fixes.map(l => l.replace(/^-/, ''));
  assert.deepEqual(words.filter(w => !dict.has(w)), []);
  assert.deepEqual(words.filter((w, i) => words.indexOf(w) !== i), []);
  for (const l of fixes) assert.equal(dict.isKnown(l.replace(/^-/, '')), l[0] !== '-', l);
});
test('new words may end in -S or -ING when the root changes', () => {
  for (const [old, word] of [['RIDE', 'SIRED'], ['NOT', 'TONS'], ['TON', 'SNOT'], ['OX', 'BOX'], ['RIDE', 'DRIES'], ['GIN', 'RINGS'], ['RAN', 'EARNING'],
    ['CAR', 'CARD'], ['TEA', 'TEAR'], ['CORN', 'CORNER'], ['PART', 'PARTY'], ['TEMP', 'TEMPERS']])
    assert.ok(from([old], word).ok, `${old} -> ${word}: ${from([old], word).reason}`);
});
test('the same root is still refused', () => {
  for (const [old, word] of [['RIDE', 'RIDES'], ['RIDE', 'RIDER'], ['RIDE', 'RIDERS'], ['TON', 'TONS'], ['BOX', 'BOXES'], ['BOX', 'BOXING'], ['BLOG', 'BLOGGER'],
    ['BLOG', 'BLOGGING'], ['RIFLE', 'RIFLED'], ['HAPPY', 'UNHAPPY'], ['JUMP', 'JUMPING'], ['FAST', 'FASTEST']])
    assert.match(from([old], word).reason ?? 'allowed', /same root/, `${old} -> ${word}`);
});

test('endings the definitions do not explain are still the same root', () => {
  for (const pair of 'CARE/CARELESS CARE/CAREFUL HELP/HELPFUL DIRT/DIRTY ACT/ACTOR ACT/ACTION HAND/HANDY LOVE/LOVELY REAL/REALIZE FOOL/FOOLISH MESS/MESSY HAT/HATTER TRUE/TRULY DONE/UNDONE'.split(' ')) {
    const [a, b] = pair.split('/');
    assert.ok(dict.sameRoot(a, b), pair);
  }
});
test('lookalikes are different roots', () => {
  for (const pair of 'TAIL/TAILOR SEVER/SEVERAL EVER/EVERY LET/LETTER BUR/BURY WIG/WIGGLY SHE/SHY PLIERS/REPLIERS ACHES/REACHES MISS/MISSAL PEN/PENNY STAB/STABLY'.split(' ')) {
    const [a, b] = pair.split('/');
    assert.equal(dict.sameRoot(a, b), false, pair);
  }
});

test('the examples in the rules window are true', () => {
  const page = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const rows = [...page.matchAll(/<tr class="(yes|no)"><td>(.*?)<\/td><td>(.*?)<\/td>/g)];
  assert.equal(rows.length, 5);
  for (const [, answer, olds, word] of rows)
    assert.equal(judge(word, 'a', olds.split(' + ').map((text, id) => ({ id: id + 1, text, owner: 'b' })), word === 'DIRE' ? [] : [...'SB'], dict).ok, answer === 'yes', word);
});
