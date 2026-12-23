// Ways a speech recogniser may write down a letter's name.
const LETTER_NAMES = {
  A: 'ay eh hey', B: 'be bee', C: 'see sea cee', D: 'dee', E: 'ee', F: 'ef eff', G: 'gee', H: 'aitch', I: 'eye aye',
  J: 'jay', K: 'kay', L: 'el ell elle', M: 'em', N: 'en', O: 'oh owe 0', P: 'pea pee', Q: 'cue queue', R: 'are ar',
  S: 'ess es', T: 'tea tee', U: 'you', V: 'vee', W: '', X: 'ex', Y: 'why', Z: 'zee zed',
};
const LETTER_OF = new Map(Object.entries(LETTER_NAMES)
  .flatMap(([letter, names]) => [letter.toLowerCase(), ...names.split(' ').filter(Boolean)].map(n => [n, letter])));

// Split a transcript into plain words and runs of spoken letters.
function parseSpeech(transcript) {
  const tokens = transcript.split(/[^A-Za-z0-9']+/).filter(Boolean);
  const parts = [];
  for (let i = 0; i < tokens.length; i++) {
    const used = [tokens[i]];
    let letters = LETTER_OF.get(tokens[i].toLowerCase());
    if (/^double$/i.test(tokens[i]) && tokens[i + 1]) {
      const next = LETTER_OF.get(tokens[i + 1].toLowerCase());
      if (next) { letters = next === 'U' ? 'W' : next + next; used.push(tokens[++i]); }
    }
    if (!letters && /^[A-Z]{2,}$/.test(tokens[i])) letters = tokens[i]; // "LO S E"
    const run = parts.at(-1);
    if (letters && run?.letters) { run.letters += letters; run.tokens.push(...used); }
    else parts.push({ letters, tokens: used });
  }
  // One or two letters, or one word repeated ("tea tea tea"), is ordinary speech.
  for (const p of parts) p.spelled = p.letters?.length >= 3 && new Set(p.tokens.map(t => t.toLowerCase())).size > 1;
  return parts;
}

// Letters can get glued together ("el am be", "la MB"), so also read the whole phrase as one spelled word.
function glued(parts) {
  if (parts.length < 2 || !parts.some(p => p.letters)) return [];
  const text = parts.map(p => p.letters ?? p.tokens.join('')).join('').toUpperCase();
  return text.length >= 3 && text.length <= 15 ? [text] : [];
}

// `results` is a list of phrases, each a list of transcripts with the best guess first.
function wordsHeard(results) {
  const depth = Math.max(0, ...results.map(r => r.length));
  const readings = Array.from({ length: depth }, (_, rank) => parseSpeech(results.map(r => r[rank] ?? r[0]).join(' ')));
  // If the best guess is nothing but letters, ignore stray words in the other guesses.
  const onlySpelling = readings[0]?.length === 1 && readings[0][0].spelled;
  // A lone letter other than A or I means spelling, so the glued word is tried before its pieces.
  const loneLetter = parts => parts.some(p => p.tokens.some(t => /^[b-hj-z]$/i.test(t)));
  const words = readings.flatMap(parts => [
    ...(!onlySpelling && loneLetter(parts) ? glued(parts) : []),
    ...parts.filter(p => p.spelled).map(p => p.letters),
    ...(onlySpelling ? [] : parts.filter(p => !p.spelled).flatMap(p => p.tokens)),
  ]);
  if (!onlySpelling) words.push(...readings.flatMap(glued));
  return [...new Set(words.map(w => w.toUpperCase()))];
}

// True when everything so far could be the start of a word being spelled.
const maybeSpelling = results => parseSpeech(results.map(r => r[0]).join(' ')).every(p => p.letters);
