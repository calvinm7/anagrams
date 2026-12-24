const BAG = { A: [9, 1], B: [2, 3], C: [2, 3], D: [4, 2], E: [12, 1], F: [2, 4], G: [3, 2], H: [2, 4], I: [9, 1],
  J: [1, 8], K: [1, 5], L: [4, 1], M: [2, 3], N: [6, 1], O: [8, 1], P: [2, 3], Q: [1, 10], R: [6, 1], S: [4, 1],
  T: [6, 1], U: [4, 1], V: [2, 4], W: [2, 4], X: [1, 8], Y: [2, 4], Z: [1, 10] };

export const MIN_LENGTH = 3;
export const points = letter => BAG[letter][1];
export const score = word => [...word].reduce((n, l) => n + points(l), 0);

export function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const newBag = () => shuffle(Object.entries(BAG).flatMap(([l, [n]]) => Array(n).fill(l)));

// Drop tiles at random inside a rounded pile, keeping most of them from landing on each other.
export function scatter(n, aspect = 3.5) {
  const spacing = 0.72 * Math.sqrt((aspect * 0.87) / n);
  const spots = [];
  while (spots.length < n) {
    let best = null;
    for (let tries = 0; tries < 60; tries++) {
      const x = Math.random(), y = Math.random();
      if (Math.abs(2 * x - 1) ** 2.8 + Math.abs(2 * y - 1) ** 2.8 > 1) continue;
      const gap = Math.min(...spots.map(s => Math.hypot((s.x - x) * aspect, s.y - y)));
      if (!best || gap > best.gap) best = { x, y, gap };
      if (gap >= spacing) { best = { x, y, gap }; break; }
    }
    if (best) spots.push({ x: best.x, y: best.y, r: Math.round(Math.random() * 70 - 35) });
  }
  return spots;
}

const count = letters => {
  const c = {};
  for (const l of letters) c[l] = (c[l] ?? 0) + 1;
  return c;
};

function subtract(from, letters) {
  const left = { ...from };
  for (const l of letters) {
    if (!left[l]) return null;
    left[l]--;
  }
  return left;
}

// Every way to build `word` from whole existing words plus at least one loose letter.
export function waysToBuild(word, existing, loose) {
  const board = count(loose);
  const ways = [];
  const walk = (need, size, start, used) => {
    if (size > 0 && Object.entries(need).every(([l, n]) => (board[l] ?? 0) >= n)) ways.push(used);
    for (let i = start; i < existing.length; i++) {
      const w = existing[i];
      if (w.text.length >= size) continue;
      const left = subtract(need, w.text);
      if (left) walk(left, size - w.text.length, i + 1, [...used, w]);
    }
  };
  walk(count(word), word.length, 0, []);
  return ways;
}

export function judge(word, playerId, existing, loose, dict) {
  if (word.length < MIN_LENGTH) return { ok: false, reason: `Words need at least ${MIN_LENGTH} letters.` };
  if (!dict.has(word)) return { ok: false, reason: `${word} isn't in the dictionary.` };
  if (!dict.isKnown(word)) return { ok: false, reason: `${word} is too obscure.` };
  const ways = waysToBuild(word, existing, loose);
  if (!ways.length) return { ok: false, reason: `The letters for ${word} aren't available.` };
  const legal = ways.filter(used => used.every(w => !dict.sameRoot(w.text, word)));
  if (!legal.length) {
    const old = ways.flat().find(w => dict.sameRoot(w.text, word));
    return { ok: false, reason: `Not valid: same root word as ${old.text}` };
  }
  // Best for the claimer: take the most from opponents, then spend the least of their own.
  const total = (used, mine) => used.filter(w => (w.owner === playerId) === mine).reduce((n, w) => n + score(w.text), 0);
  legal.sort((a, b) => total(b, false) - total(a, false) || total(a, true) - total(b, true));
  return { ok: true, uses: legal[0] };
}
