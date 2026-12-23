import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const page = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../public/speech.js', import.meta.url), 'utf8'), page);
const heard = (...results) => [...page.wordsHeard(results.map(r => [r].flat()))];

test('spelled letters become a word, however they are written down', () => {
  for (const said of ['L O S E', 'l o s e', 'L-O-S-E', 'L.O.S.E.', 'el oh es ee', 'LO S E', 'L 0 S E'])
    assert.equal(heard(said)[0], 'LOSE', said);
  assert.deepEqual(heard('are eye dee'), ['RID']);
});
test('letters glued into chunks', () => {
  for (const said of ['el am be', 'L am B', 'la MB', 'lam b', 'LA MB', 'L a.m. b']) assert.ok(heard(said).includes('LAMB'), said);
});
test('the whole spelled word beats its pieces', () => assert.equal(heard('lam b')[0], 'LAMB'));
test('pauses between letters', () => assert.deepEqual(heard('L', 'O', 'S', 'E'), ['LOSE']));
test('double letters and W', () => {
  assert.deepEqual(heard('B A double L'), ['BALL']);
  assert.deepEqual(heard('double you I N'), ['WIN']);
});
test('stray words are ignored when the best guess is spelling', () => assert.deepEqual(heard(['R I D', 'are idea']), ['RID']));
test('saying the word and spelling it', () => assert.ok(heard('lose L O S E').includes('LOSE')));
test('ordinary words still work', () => {
  assert.deepEqual(heard('tea'), ['TEA']);
  assert.deepEqual(heard('tea tea tea'), ['TEA']);
  assert.ok(heard('I see a rat').includes('RAT'));
  assert.deepEqual(heard(['read', 'rid']), ['READ', 'RID']);
});
