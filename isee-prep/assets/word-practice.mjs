// Word practice: drills generated from the glossary entries themselves, so every
// vocabulary word can be practised without extra authoring. DOM-free, so the unit
// tests can hammer it with a seeded random generator.
//
// The drills are the two item types of ISEE Verbal Reasoning (the test has no antonym items):
//  * synonym   - Part One: pick the word closest in meaning to the headword
//  * sentence  - Part Two: the entry's example sentence with the word blanked out
//
// Distractors are screened against a graph of known synonyms so that a wrong choice
// is never a recorded synonym of the answer.

export const QUESTION_TYPES = ["synonym", "sentence"];
export const BLANK = "_____";
export const CHOICE_COUNT = 4;

export const PLAIN_WORD = /^[a-zà-ÿ]+(?:-[a-zà-ÿ]+)*$/;
const OPPOSITE_NOTE = /Opposites?(?: words?)?:\s*([^.;]+)/i;
export const TOKEN = /[\p{L}]+(?:['’-][\p{L}]+)*/gu;

export const lower = (text) => String(text).normalize("NFC").toLowerCase().replace(/[’‘]/g, "'");
export const firstPos = (term) => String(term.pos ?? "").split("/")[0];

export function seededRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(items, rng) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rng() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

const pick = (items, rng) => items[Math.floor(rng() * items.length)];

// --- Words in sentences ---------------------------------------------------------------

// Irregular spellings the regular rules below cannot produce.
const IRREGULAR_FORMS = {
  beseech: ["besought"],
  dwell: ["dwelt"],
  overthrow: ["overthrew", "overthrown"],
  withdraw: ["withdrew", "withdrawn"],
  withstand: ["withstood"]
};

// Regular spellings a headword takes inside a sentence (plural, past, -ing, y -> ied ...).
export function wordForms(word) {
  const w = lower(word);
  const forms = new Set([w, `${w}s`, `${w}es`, `${w}ed`, `${w}d`, `${w}ing`, ...(IRREGULAR_FORMS[w] ?? [])]);
  if (w.endsWith("e")) forms.add(`${w.slice(0, -1)}ing`);
  if (w.endsWith("ie")) forms.add(`${w.slice(0, -2)}ying`);
  if (/[^aeiou]y$/.test(w)) {
    forms.add(`${w.slice(0, -1)}ies`);
    forms.add(`${w.slice(0, -1)}ied`);
  }
  if (/[^aeiou][aeiou][bdfgklmnprstz]$/.test(w)) {
    forms.add(`${w}${w.slice(-1)}ed`);
    forms.add(`${w}${w.slice(-1)}ing`);
  }
  return forms;
}

// Locations of the headword (in any regular or listed irregular form) inside a sentence.
export function findForms(sentence, word) {
  const forms = wordForms(word);
  const hits = [];
  for (const match of String(sentence ?? "").matchAll(TOKEN)) {
    const token = lower(match[0]);
    if (forms.has(token) || forms.has(token.replace(/'s$/, ""))) hits.push({ start: match.index, end: match.index + match[0].length, text: match[0] });
  }
  return hits;
}

// The sentence with each form of the word replaced by a blank ("a" -> "a(n)" so the article gives nothing away).
export function blankSentence(sentence, hits) {
  let out = String(sentence);
  for (const hit of [...hits].reverse()) out = out.slice(0, hit.start) + BLANK + out.slice(hit.end);
  return out.replace(/\b(a|an)(\s+)(?=_{5})/gi, (_, article, space) => `${article[0] === "A" ? "A" : "a"}(n)${space}`);
}

// --- Synonyms and opposites -----------------------------------------------------------

// Opposites named in a note ("Opposite: scarce." / "Opposite: peaceful or gentle.").
// They are never asked about; they only serve as tempting wrong choices in synonym questions.
export function antonymsOf(term) {
  const match = OPPOSITE_NOTE.exec(term.noteEn ?? "");
  if (!match) return [];
  const own = lower(term.en);
  const words = [];
  for (const part of match[1].replace(/\([^)]*\)/g, "").split(/,|\bor\b|\band\b|\//)) {
    const word = lower(part.replace(/[“”"‘’']/g, "").trim());
    if (PLAIN_WORD.test(word) && word !== own && !words.includes(word)) words.push(word);
  }
  return words;
}

export function singleWordSynonyms(term) {
  const own = lower(term.en);
  return (term.synonyms ?? []).map(lower).filter((word) => PLAIN_WORD.test(word) && word.length >= 3 && !sameFamily(word, own));
}

function commonPrefix(a, b) {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  return index;
}

// Spelling variants of one word (approximate / approximately) are never offered together.
export function sameFamily(a, b) {
  const x = lower(a);
  const y = lower(b);
  return commonPrefix(x, y) >= Math.max(4, Math.min(x.length, y.length) - 2);
}

export function zhSenses(term) {
  return String(term.zh ?? "")
    .replace(/（[^）]*）/g, "")
    .split(/[；;，,、]/)
    .map((sense) => sense.trim().replace(/[的地得]$/u, ""))
    .filter((sense) => sense.length >= 2);
}

export function sharesMeaning(a, b) {
  const left = zhSenses(a);
  return zhSenses(b).some((sense) => left.some((other) => other === sense || other.includes(sense) || sense.includes(other)));
}

// The word graph over the whole glossary: who is a synonym of whom, plus each entry's recorded opposites.
export function createWordBank(glossary) {
  const vocab = glossary.filter((term) => term.kind === "vocab");
  const synonyms = new Map();
  const antonyms = new Map();
  const link = (map, a, b) => {
    if (a === b) return;
    if (!map.has(a)) map.set(a, new Set());
    if (!map.has(b)) map.set(b, new Set());
    map.get(a).add(b);
    map.get(b).add(a);
  };
  for (const term of vocab) {
    const group = [lower(term.en), ...(term.synonyms ?? []).map(lower)];
    for (let i = 0; i < group.length; i += 1) for (let j = i + 1; j < group.length; j += 1) link(synonyms, group[i], group[j]);
    antonyms.set(term.en, antonymsOf(term));
  }
  const equivalents = new Map();
  // The word, its recorded synonyms, and anything that shares a synonym list with it.
  const equivalent = (word) => {
    if (!equivalents.has(word)) equivalents.set(word, new Set([word, ...(synonyms.get(word) ?? [])]));
    return equivalents.get(word);
  };
  return {
    vocab,
    antonymsOf: (term) => antonyms.get(term.en) ?? antonymsOf(term),
    equivalent
  };
}

// --- Question building ----------------------------------------------------------------

// A drill context: the word graph plus the pool of words for one level (distractors never come from another level).
export function createContext(bank, levelTerms, rng = Math.random) {
  const headwordsByPos = new Map();
  const simpleWordsByPos = new Map();
  const push = (map, pos, entry) => {
    if (!map.has(pos)) map.set(pos, []);
    map.get(pos).push(entry);
  };
  const seen = new Set();
  for (const term of levelTerms) {
    const pos = firstPos(term);
    push(headwordsByPos, pos, term);
    // Only single-part-of-speech entries feed the pool of plain words: for "n./v." entries a synonym could belong to either sense.
    if (String(term.pos).includes("/")) continue;
    for (const word of [...singleWordSynonyms(term), ...bank.antonymsOf(term)]) {
      const key = `${pos}|${word}`;
      if (seen.has(key)) continue;
      seen.add(key);
      push(simpleWordsByPos, pos, { text: word, category: term.categoryEn });
    }
  }
  return { bank, levelTerms, headwordsByPos, simpleWordsByPos, rng };
}

// Picks `count` distractors: other themes first, no spelling variants of each other or of the answer.
function takeDistractors(ctx, candidates, count, { category, reject }) {
  const shuffled = shuffle(candidates, ctx.rng);
  const ordered = [...shuffled.filter((item) => item.category !== category), ...shuffled.filter((item) => item.category === category)];
  const picked = [];
  for (const item of ordered) {
    if (picked.length === count) break;
    if (reject(item) || picked.some((other) => lower(other.text) === lower(item.text) || sameFamily(other.text, item.text))) continue;
    picked.push(item);
  }
  return picked.length === count ? picked : null;
}

function assemble(ctx, base, correct, distractors) {
  const choices = shuffle([correct, ...distractors], ctx.rng);
  return { ...base, choices, answer: choices.indexOf(correct) };
}

function sentenceQuestion(ctx, term) {
  const hits = findForms(term.exampleEn, term.en);
  if (!hits.length) return null;
  const own = lower(term.en);
  const taken = new Set([...String(term.exampleEn).matchAll(TOKEN)].map((match) => lower(match[0])));
  const equivalent = ctx.bank.equivalent(own);
  const candidates = (ctx.headwordsByPos.get(firstPos(term)) ?? [])
    .filter((other) => other !== term)
    .map((other) => ({ text: other.en, category: other.categoryEn, term: other }));
  const picked = takeDistractors(ctx, candidates, CHOICE_COUNT - 1, {
    category: term.categoryEn,
    reject: (item) => {
      const word = lower(item.text);
      return equivalent.has(word) || sameFamily(word, own) || sharesMeaning(term, item.term)
        || [...wordForms(word)].some((form) => taken.has(form));
    }
  });
  if (!picked) return null;
  return assemble(ctx, {
    id: `sentence:${term.en}`,
    type: "sentence",
    word: term.en,
    pos: firstPos(term),
    stem: blankSentence(term.exampleEn, hits),
    surface: hits[0].text
  }, term.en, picked.map((item) => item.text));
}

function synonymQuestion(ctx, term) {
  const own = lower(term.en);
  const options = singleWordSynonyms(term);
  if (!options.length) return null;
  const correct = pick(options, ctx.rng);
  const blocked = new Set([...ctx.bank.equivalent(own), ...ctx.bank.equivalent(correct)]);
  // A genuine opposite makes a good wrong answer, so offer one when the word has a recorded opposite.
  const opposites = ctx.bank.antonymsOf(term).filter((word) => !blocked.has(word) && !sameFamily(word, correct) && !sameFamily(word, own));
  const trap = opposites.length && ctx.rng() < 0.5 ? [pick(opposites, ctx.rng)] : [];
  const pool = (ctx.simpleWordsByPos.get(firstPos(term)) ?? []).filter((item) => !trap.includes(item.text));
  const picked = takeDistractors(ctx, pool, CHOICE_COUNT - 1 - trap.length, {
    category: term.categoryEn,
    reject: (item) => blocked.has(item.text) || sameFamily(item.text, own) || sameFamily(item.text, correct) || trap.some((word) => sameFamily(word, item.text))
  });
  if (!picked) return null;
  return assemble(ctx, { id: `synonym:${term.en}`, type: "synonym", word: term.en, pos: firstPos(term), stem: term.en }, correct, [...trap, ...picked.map((item) => item.text)]);
}

const BUILDERS = { synonym: synonymQuestion, sentence: sentenceQuestion };

// One question of `type` for the word, or null when the entry cannot support it.
export function buildQuestion(ctx, term, type) {
  const build = BUILDERS[type];
  return build ? build(ctx, term) : null;
}

// Which drills a word can support (cheap; buildQuestion may still decline when no clean distractors exist).
export function eligibility(ctx, term) {
  return {
    synonym: singleWordSynonyms(term).length > 0,
    sentence: findForms(term.exampleEn, term.en).length > 0
  };
}

export function summarizeEligibility(ctx, terms) {
  const totals = { words: terms.length, ...Object.fromEntries(QUESTION_TYPES.map((type) => [type, 0])) };
  for (const term of terms) {
    const can = eligibility(ctx, term);
    for (const type of QUESTION_TYPES) if (can[type]) totals[type] += 1;
  }
  return totals;
}

// Spreads the requested types across the slots of a session, in random order.
function slotTypes(types, count, rng) {
  return shuffle(Array.from({ length: count }, (_, index) => types[index % types.length]), rng);
}

// A session of up to `count` questions about distinct words.
export function buildSession(ctx, { terms, types = QUESTION_TYPES, count = 10 }) {
  const chosen = types.filter((type) => QUESTION_TYPES.includes(type));
  if (!chosen.length || !terms.length) return [];
  const order = shuffle(terms, ctx.rng);
  const used = new Set();
  const questions = [];
  for (const slot of slotTypes(chosen, count, ctx.rng)) {
    let made = null;
    for (const type of [slot, ...chosen.filter((other) => other !== slot)]) {
      for (const term of order) {
        if (used.has(term.en)) continue;
        made = buildQuestion(ctx, term, type);
        if (made) {
          used.add(term.en);
          break;
        }
      }
      if (made) break;
    }
    if (made) questions.push(made);
  }
  return questions;
}
