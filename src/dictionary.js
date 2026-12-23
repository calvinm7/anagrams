import fs from 'node:fs';

// RIDE + D or R is covered by ED and ER, which also try the base with its E put back.
const SUFFIXES = ['S', 'ES', 'ED', 'ING', 'ER', 'OR', 'EST', 'Y', 'LY', 'NESS', 'LESS',
  'FUL', 'ISH', 'ABLE', 'IBLE', 'MENT', 'ION', 'IST', 'ISM', 'IZE', 'EN', 'AL', 'IC', 'OUS', 'IVE'];
const PREFIXES = ['UN', 'RE', 'DIS', 'MIS', 'NON', 'PRE', 'OVER', 'OUT', 'UNDER'];

// The list spells out every form made with these, so its entries settle them.
const INFLECTIONS = new Set(['S', 'ES', 'ED', 'ING', 'EST']);
const DROPS_E = /[AEIOUY].*[^AEIOU]$|^[AEIOU][^AEIOU]$/;
const SHORT_STEM = /^[^AEIOU]*[AEIOU][^AEIOUWXY]$/;

function affixBases(word) {
  const groups = [];
  for (const s of SUFFIXES) {
    if (!word.endsWith(s)) continue;
    const stem = word.slice(0, -s.length);
    const vowelNext = /^[AEIOUY]/.test(s);
    const withE = stem + 'E';
    // HOPER comes from HOPE, HOPPER from HOP.
    const bases = vowelNext && SHORT_STEM.test(stem) ? [withE, stem] : [stem, withE];
    if (stem.at(-1) === stem.at(-2)) bases.splice(1, 0, stem.slice(0, -1));
    if (stem.endsWith('I')) bases.unshift(stem.slice(0, -1) + 'Y');
    const likely = bases.filter(b => b === stem || b.endsWith('Y') || (vowelNext && (b !== withE || DROPS_E.test(stem))));
    groups.push({ bases, likely: INFLECTIONS.has(s) ? [] : likely });
  }
  for (const p of PREFIXES) if (word.startsWith(p)) {
    const bases = [word.slice(p.length)];
    groups.push({ bases, likely: bases, prefix: true });
  }
  for (const g of groups) g.bases = g.bases.filter(b => b.length >= 3 && b !== word);
  return groups;
}

export class Dictionary {
  // Each line is either "WORD" or "WORD definition <root=pos> [pos FORM, FORM]".
  constructor(lines, exceptions = {}, common = []) {
    this.definitions = new Map();
    this.lemmas = new Map();
    this.common = new Set(common);
    for (const line of lines) {
      const m = /^([A-Z]+)(?:\s+(.*))?$/.exec(line.trim());
      if (m) this.definitions.set(m[1], m[2] ?? '');
    }
    for (const [word, def] of this.definitions) {
      if (!def) continue;
      for (const [, root] of def.matchAll(/<([a-z]+)=[a-z]+>/g)) this.#link(word, root.toUpperCase());
      for (const [, forms] of def.matchAll(/\[[a-z]+ ([^\]]*)\]/g))
        for (const form of forms.match(/[A-Z]+/g) ?? []) this.#link(form, word);
      for (const [, form] of def.matchAll(/: ([A-Z]+) \[/g)) this.#link(form, word);
    }
    this.hasDefinitions = [...this.definitions.values()].some(Boolean);
    this.different = pairSet(exceptions.differentRoots);
    this.same = pairSet(exceptions.sameRoot);
  }

  get size() { return this.definitions.size; }
  has(word) { return this.definitions.has(word); }

  #link(form, root) {
    if (form === root) return;
    if (!this.lemmas.has(form)) this.lemmas.set(form, new Set());
    this.lemmas.get(form).add(root);
  }

  #lemmasOf(word) { return new Set([word, ...(this.lemmas.get(word) ?? [])]); }

  // Definitions often leave out the base (CARELESS never mentions CARE), so the likeliest base of a
  // regular ending counts too. Lookalikes such as SHOW/SHOWER are listed as exceptions.
  #derivesFrom(word, base, likeliest) {
    if (this.different.has(pairKey(word, base))) return false;
    if (this.same.has(pairKey(word, base))) return true;
    if (!this.has(base)) return false;
    if (!this.hasDefinitions || likeliest) return true;
    const family = this.#lemmasOf(base);
    return (this.definitions.get(word) ?? '').toUpperCase().match(/[A-Z]+/g)
      ?.some(w => [...this.#lemmasOf(w)].some(l => family.has(l))) ?? false;
  }

  roots(word) {
    const found = this.#lemmasOf(word);
    for (const w of found) // grows while iterating
      for (const { bases, likely, prefix } of affixBases(w)) {
        // REPLIERS is a form of REPLIER, not RE + PLIERS.
        const likeliest = prefix && this.lemmas.has(w) ? null : likely.find(b => b.length >= 3 && b !== w && this.has(b));
        for (const base of bases) if (this.#derivesFrom(w, base, base === likeliest)) for (const l of this.#lemmasOf(base)) found.add(l);
      }
    return found;
  }

  sameRoot(a, b) {
    for (const x of this.#lemmasOf(a)) for (const y of this.#lemmasOf(b)) {
      if (this.different.has(pairKey(x, y))) return false;
      if (this.same.has(pairKey(x, y))) return true;
    }
    const ra = this.roots(a);
    return [...this.roots(b)].some(r => ra.has(r));
  }
}

const pairKey = (a, b) => [a, b].sort().join('|');
const pairSet = pairs => new Set((pairs ?? []).map(([a, b]) => pairKey(a, b)));

export function loadDictionary(dataDir) {
  const lines = file => fs.readFileSync(`${dataDir}/${file}`, 'utf8').split('\n');
  return new Dictionary(lines('NWL2023.txt'), JSON.parse(lines('root-exceptions.json').join('\n')), lines('common-words.txt'));
}
