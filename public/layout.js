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
function spreadTiles(tiles, width, height) {
  let size = Math.min(56, 0.7 * Math.sqrt(width * height / tiles.length));
  for (; ; size *= 0.96) {
    const padded = size * 1.08, edge = size * 0.7;
    const spots = tiles.map(t => ({ x: edge + t.x * (width - 2 * edge), y: edge + t.y * (height - 2 * edge), r: t.r }));
    for (let round = 0; round < 250; round++) {
      let touching = false;
      for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
        const a = spots[i], b = spots[j];
        if (!squaresTouch(a, b, padded)) continue;
        touching = true;
        const dx = b.x - a.x || 0.01, dy = b.y - a.y || 0.01, d = Math.hypot(dx, dy);
        const push = size * 0.04;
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
