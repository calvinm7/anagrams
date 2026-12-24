// How tiles are sized and spaced. The pile is the loose tiles; a rack holds one player's words.
const FIT = {
  desktop: {
    pile: { largest: 56, fill: 0.7, gap: 1.08, edge: 0.7, push: 0.04, rounds: 250, tilt: 1, raised: 1 },
    rack: { mine: 42, theirs: 42, smallest: 12, step: 2, wordGap: 0.5, lineGap: 6, centred: true },
  },
  // Straighter tiles pack tighter, so each can be bigger. Letters in play stand a little larger than face-down tiles.
  touch: {
    pile: { largest: 36, fill: 0.8, gap: 1.05, edge: 0.68, push: 0.05, rounds: 160, tilt: 0.45, raised: 1.22 },
    rack: { mine: 26, theirs: 20, smallest: 8, step: 1, wordGap: 0.55, lineGap: 5, centred: false },
    // Below this tile size, words take room from the pile, this many pixels at a time, until this share of the pile is left.
    grow: { below: 16, by: 40, pileShare: 0.5 },
  },
};

// Two tilted squares are apart if a line can be drawn between them along one of their sides.
function squaresTouch(a, b, size) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d >= size * Math.SQRT2) return false;
  if (d < size) return true;
  const turn = (b.r - a.r) * Math.PI / 180;
  const reach = size / 2 * (1 + Math.abs(Math.cos(turn)) + Math.abs(Math.sin(turn)));
  return [a.r, b.r].every(r => {
    const c = Math.cos(r * Math.PI / 180), s = Math.sin(r * Math.PI / 180);
    return Math.abs(dx * c + dy * s) < reach && Math.abs(dy * c - dx * s) < reach;
  });
}

// Turn 0..1 positions into pixel centres with no two tiles touching, shrinking the tiles if they can't all fit.
function spreadTiles(tiles, width, height, fit) {
  let size = Math.min(fit.largest, fit.fill * Math.sqrt(width * height / tiles.length));
  for (; ; size *= 0.96) {
    const padded = size * fit.gap * (size === fit.largest ? fit.raised : 1), edge = size * fit.edge, apart = padded * Math.SQRT2;
    const spots = tiles.map(t => ({ x: edge + t.x * (width - 2 * edge), y: edge + t.y * (height - 2 * edge), r: t.r * fit.tilt }));
    for (let round = 0; round < fit.rounds; round++) {
      let touching = false;
      for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
        const a = spots[i], b = spots[j];
        if (Math.abs(b.x - a.x) > apart || Math.abs(b.y - a.y) > apart) continue; // most pairs, and far quicker to tell
        if (!squaresTouch(a, b, padded)) continue;
        touching = true;
        const dx = b.x - a.x || 0.01, dy = b.y - a.y || 0.01, d = Math.hypot(dx, dy);
        const push = size * fit.push;
        for (const [s, sign] of [[a, -1], [b, 1]]) {
          s.x = Math.min(width - edge, Math.max(edge, s.x + sign * push * dx / d));
          s.y = Math.min(height - edge, Math.max(edge, s.y + sign * push * dy / d));
        }
      }
      if (!touching) return { size, spots };
    }
    if (size < 8) return { size, spots };
  }
}

// Break a player's words into lines, keeping each word whole.
function wrapWords(words, width, size, fit) {
  const gap = size * fit.wordGap, lines = [];
  for (const w of words) {
    const wide = w.tiles.length * (size + 1), line = lines.at(-1);
    if (line && line.width + gap + wide <= width) { line.words.push(w); line.width += gap + wide; }
    else lines.push({ words: [w], width: wide });
  }
  return { lines, height: Math.max(0, lines.length * (size + fit.lineGap) - fit.lineGap), tooWide: lines.some(l => l.width > width) };
}

// Largest tile size at which every word fits in the rack.
function layoutRack(rect, words, largest, fit) {
  for (let size = largest; ; size -= fit.step) {
    const { lines, height, tooWide } = wrapWords(words, rect.width, size, fit);
    if ((tooWide || height > rect.height) && size > fit.smallest) continue;
    const spots = new Map();
    lines.forEach((line, row) => {
      let x = rect.left + (fit.centred ? (rect.width - line.width) / 2 : 0);
      for (const w of line.words) {
        w.tiles.forEach((id, i) => spots.set(id, { x: x + (i + 0.5) * (size + 1), y: rect.top + row * (size + fit.lineGap) + size / 2, size, r: 0 }));
        x += w.tiles.length * (size + 1) + size * fit.wordGap;
      }
    });
    return spots;
  }
}

// Row heights for stacked racks: the largest tile size that fits them all, with each row as tall as its words need.
function shareRows(racks, width, height, shortest, fit) {
  for (let size = fit.theirs; ; size -= fit.step) {
    const rows = racks.map(words => Math.max(shortest, wrapWords(words, width, size, fit).height));
    if (rows.reduce((a, b) => a + b, 0) <= height || size <= fit.smallest) return rows;
  }
}
