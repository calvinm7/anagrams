import { judge, score } from './rules.js';

// thinkMs: how long a bot takes to call a word once it can be made, picked at random from the range.
// maxLetters: the longest word it knows. commonOnly: it skips words most people don't know.
export const BOTS = {
  easy: { name: 'Easy bot', thinkMs: [9000, 16000], maxLetters: 4, commonOnly: true },
  medium: { name: 'Medium bot', thinkMs: [5000, 9000], maxLetters: 6, commonOnly: true },
  hard: { name: 'Hard bot', thinkMs: [2000, 4000], maxLetters: 8 },
  superhuman: { name: 'Superhuman bot', thinkMs: [300, 700], maxLetters: 15 },
};

export const thinkTime = ({ thinkMs: [least, most] }) => least + Math.random() * (most - least);

const A = 'A'.charCodeAt(0);
function tally(letters) {
  const counts = new Uint8Array(26);
  for (const l of letters) counts[l.charCodeAt(0) - A]++;
  return counts;
}

const indexes = new WeakMap(); // dictionary -> its words with their letters already counted
function indexOf(dict) {
  if (!indexes.has(dict)) indexes.set(dict, [...dict.definitions.keys()].map(text => ({ text, counts: tally(text) })));
  return indexes.get(dict);
}

function covers(counts, need) {
  for (let i = 0; i < 26; i++) if (counts[i] < need[i]) return false;
  return true;
}

// Every dictionary word whose letters can be made from whole existing words plus at least one loose letter.
export function buildable(existing, loose, maxLetters, dict) {
  const board = tally(loose);
  const everything = tally([...loose, ...existing.flatMap(w => [...w.text])]);
  const found = new Set();
  const walk = (candidates, start, used, size) => {
    const reach = board.map((n, i) => n + used[i]);
    for (const { text, counts } of candidates) if (text.length > size && covers(reach, counts)) found.add(text);
    for (let i = start; i < existing.length; i++) {
      const length = size + existing[i].text.length;
      if (length >= maxLetters) continue;
      const need = tally(existing[i].text).map((n, l) => n + used[l]);
      const rest = candidates.filter(c => c.text.length > length && covers(c.counts, need));
      if (rest.length) walk(rest, i + 1, need, length);
    }
  };
  walk(indexOf(dict).filter(c => c.text.length <= maxLetters && covers(everything, c.counts)), 0, new Uint8Array(26), 0);
  return [...found];
}

// The legal word that puts this player furthest ahead, or null.
export function bestWord(words, { maxLetters, commonOnly }, playerId, existing, loose, dict) {
  let best = null, most = 0;
  const ranked = words.filter(w => w.length <= maxLetters && (!commonOnly || dict.common.has(w))).map(word => ({ word, points: score(word) })).sort((a, b) => b.points - a.points);
  for (const { word, points } of ranked) {
    if (points * 2 <= most) break; // stealing can at most double a word's worth
    const verdict = judge(word, playerId, existing, loose, dict);
    if (!verdict.ok) continue;
    const gain = verdict.uses.reduce((n, w) => n + (w.owner === playerId ? -1 : 1) * score(w.text), points);
    if (gain > most) { best = word; most = gain; }
  }
  return best;
}
