// Vocab System, part 1: settings, the word model and the building blocks of sets.
//
// Implements the "ISEE 词汇学习系统 · 方法论文档" (v1.0) on top of the glossary:
//  * a word is admitted when it has a short English definition, a polarity (+ / - / 0) and at least one
//    synonym (definitions, polarity, word parts and confusable words come from content/vocab-notes.mjs);
//  * headwords that list each other as synonyms form a synonym group, which is never split across sets;
//  * groups joined by a confusable pair (eminent / imminent) form a unit, also kept in one set;
//  * the frequency tier is the word's tercile of everyday frequency (wordfreq Zipf) within the level.
// DOM-free, so the unit tests can drive it with fixed clocks and seeds.

import { createWordBank, firstPos, lower, singleWordSynonyms, TOKEN } from "./word-practice.mjs?v=202612140639";

export const POLARITIES = ["+", "-", "0"];
export const ABILITIES = ["C1", "C2", "C3", "C4", "C5", "C6"];
export const DAY_MS = 24 * 60 * 60 * 1000;

// Section 9 of the methodology, plus the few numbers it leaves to the implementation.
export const VOCAB_CONFIG = {
  // maxUnsettled: a new set waits while this many sets have not yet passed a review out of box 0.
  set: { size: 25, min: 20, max: 30, mix: { new: 0.6, due: 0.25, error: 0.15 }, maxSameRoot: 2, maxTierGap: 1, maxGroup: 5, maxUnit: 8, maxUnsettled: 3 },
  quiz: {
    poolWeight: { error: 0.45, due: 0.4, probe: 0.15 },
    dailyCap: 60,
    newToQuizRatio: 1.75,
    minDaily: 15,
    maxPerGroup: 2,
    maxItemsPerWord: 2,
    eliminableMax: 0.3,
    difficultyMix: { easy: 0.25, mid: 0.5, hard: 0.25 },
    probeWindowDays: 7,
    rootGap: 3,
    sameTypeHours: 24
  },
  items: { choices: 4, pickTwoChoices: 5, polarityMs: 5000, speedMs: 10000, fastMs: 3000, lookAlikeDice: 0.5, defOverlapMax: 0.5, lengthRatio: [0.5, 1.5] },
  srs: { intervalsDays: [0.17, 1, 3, 7, 14, 30], passWithErrorsFactor: 0.6, failDemote: 2, hardConsecutive: 2, hardRepeats: [0, 1, 4] },
  thresholds: { C1: 0.9, C2: 0.85, C3: 0.9, C4: 0.8, C5: 0.75, C6: 0.7 },
  // An ability tested on fewer items than this may have one miss (90% of 8 items would otherwise mean 8 of 8).
  smallSample: 10,
  gate: ["C1", "C2", "C4", "C5"],
  polarityErrorIsFatal: true,
  examWindowDays: 30
};

// --- Small utilities ------------------------------------------------------------------------

export function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (const char of String(text)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

// Calendar days are local: a day starts at local midnight.
export function startOfDay(time) {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

// Local midnight `days` calendar days after the day of `time`.
export function addDays(time, days) {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}

export function dayNumber(time) {
  const date = new Date(time);
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

export function dayKey(time) {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// Spelling similarity (Dice coefficient over letter pairs): "eminent" / "imminent" is 0.62.
export function dice(a, b) {
  const pairs = (word) => {
    const text = lower(word).replace(/[^a-z]/g, "");
    return Array.from({ length: Math.max(0, text.length - 1) }, (_, index) => text.slice(index, index + 2));
  };
  const left = pairs(a);
  const right = pairs(b);
  if (!left.length || !right.length) return lower(a) === lower(b) ? 1 : 0;
  const counts = new Map();
  for (const pair of left) counts.set(pair, (counts.get(pair) ?? 0) + 1);
  let shared = 0;
  for (const pair of right) {
    const count = counts.get(pair);
    if (count) {
      shared += 1;
      counts.set(pair, count - 1);
    }
  }
  return (2 * shared) / (left.length + right.length);
}

const FUNCTION_WORDS = new Set("about after also and any are as at be being by can for from has have into its more not one or other own so some someone something such than that the their them they this through too very way what when which who with without".split(" "));

// The meaningful words of a definition, used to keep two definition choices from saying the same thing.
export function contentWords(text) {
  return new Set([...String(text ?? "").matchAll(TOKEN)]
    .map((match) => lower(match[0]).replace(/(?:ies)$/, "y").replace(/(?<=[^s])s$/, ""))
    .filter((word) => word.length > 2 && !FUNCTION_WORDS.has(word)));
}

export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared / (a.size + b.size - shared);
}

function unionFind(ids) {
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (id) => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    while (parent.get(id) !== root) {
      const next = parent.get(id);
      parent.set(id, root);
      id = next;
    }
    return root;
  };
  return { find, attach: (child, root) => parent.set(child, root) };
}

// Real roots only (not prefixes or suffixes): "un-" in a dozen words of a set is fine, "dic" is not.
export function rootKeys(record, rootsByKey) {
  return record.roots.filter((key) => rootsByKey.get(key)?.type === "root");
}

// True when no real root appears in more than `limit` of the records.
export function rootsWithin(records, rootsByKey, limit) {
  const counts = new Map();
  for (const record of records) {
    for (const key of new Set(rootKeys(record, rootsByKey))) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (counts.get(key) > limit) return false;
    }
  }
  return true;
}

// True when `added` can join `base` with none of its own real roots in more than `limit` of all the records. Roots
// that `added` does not have are not counted, so an excess already in `base` does not shut out every other word.
export function rootsFit(base, added, rootsByKey, limit) {
  const keys = new Set(added.flatMap((record) => rootKeys(record, rootsByKey)));
  const counts = new Map();
  for (const record of [...base, ...added]) {
    for (const key of new Set(rootKeys(record, rootsByKey))) {
      if (!keys.has(key)) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (counts.get(key) > limit) return false;
    }
  }
  return true;
}

const byFrequency = (a, b) => b.zipf - a.zipf || a.id.localeCompare(b.id);

// --- The model of one level ------------------------------------------------------------------

function admit(term, { level, notes, zipf, rootsByKey }) {
  const id = lower(term.en);
  const note = notes[id];
  const syns = [...new Set((term.synonyms ?? []).map(lower))].filter((word) => word && word !== id);
  if (!note?.def || !POLARITIES.includes(note.pol) || !syns.length) return null;
  return {
    id,
    en: term.en,
    level,
    home: term.level,
    pos: firstPos(term),
    multiPos: String(term.pos ?? "").includes("/"),
    def: note.def,
    zh: term.zh ?? "",
    pol: note.pol,
    roots: (note.roots ?? []).filter((key) => rootsByKey.has(key)),
    conf: (note.conf ?? []).map(lower),
    syns,
    plainSyns: singleWordSynonyms(term),
    example: term.exampleEn ?? "",
    exampleZh: term.exampleZh ?? "",
    zipf: zipf[id] ?? 0,
    tier: 3,
    group: null,
    unit: null,
    term
  };
}

// Synonym groups: union of headwords that list each other (mutual links first), kept to one part of
// speech, no positive/negative clash, at most `maxGroup` words and at most two words per root.
function buildGroups(records, byId, rootsByKey, config) {
  const links = [];
  const seen = new Set();
  for (const record of records) {
    for (const word of record.syns) {
      const other = byId.get(word);
      if (!other || other === record) continue;
      const key = [record.id, other.id].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ a: record, b: other, mutual: other.syns.includes(record.id) });
    }
  }
  links.sort((x, y) => Number(y.mutual) - Number(x.mutual) || x.a.id.localeCompare(y.a.id) || x.b.id.localeCompare(y.b.id));
  const sets = new Map(records.map((record) => [record.id, [record]]));
  const groups = unionFind(records.map((record) => record.id));
  for (const { a, b } of links) {
    const left = groups.find(a.id);
    const right = groups.find(b.id);
    if (left === right) continue;
    const merged = [...sets.get(left), ...sets.get(right)];
    if (merged.length > config.set.maxGroup) continue;
    if (new Set(merged.map((record) => record.pos)).size > 1) continue;
    if (merged.some((record) => record.pol === "+") && merged.some((record) => record.pol === "-")) continue;
    if (!rootsWithin(merged, rootsByKey, config.set.maxSameRoot)) continue;
    groups.attach(right, left);
    sets.set(left, merged);
    sets.delete(right);
  }
  const result = new Map();
  for (const members of sets.values()) {
    members.sort(byFrequency);
    const id = `g-${members[0].id}`;
    members.forEach((record, index) => {
      record.group = id;
      // One anchor per group: the other members never count as the top tier.
      if (index > 0 && record.tier === 1) record.tier = 2;
    });
    result.set(id, members);
  }
  return result;
}

// Units: groups joined by confusable pairs, so both words of a pair are learnt (and tested) together.
// Inside a unit the tiers are pulled to within one of each other.
function buildUnits(records, byId, groups, rootsByKey, config) {
  const links = [];
  const seen = new Set();
  for (const record of records) {
    for (const word of record.conf) {
      const other = byId.get(word);
      if (!other || other.group === record.group) continue;
      const key = [record.id, other.id].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      links.push([record, other]);
    }
  }
  links.sort((x, y) => x[0].id.localeCompare(y[0].id) || x[1].id.localeCompare(y[1].id));
  const members = new Map([...groups].map(([id, list]) => [id, [...list]]));
  const units = unionFind([...groups.keys()]);
  for (const [a, b] of links) {
    const left = units.find(a.group);
    const right = units.find(b.group);
    if (left === right) continue;
    const merged = [...members.get(left), ...members.get(right)];
    if (merged.length > config.set.maxUnit || !rootsWithin(merged, rootsByKey, config.set.maxSameRoot)) continue;
    units.attach(right, left);
    members.set(left, merged);
    members.delete(right);
  }
  const result = [];
  for (const list of members.values()) {
    const lowest = Math.min(...list.map((record) => record.tier));
    for (const record of list) record.tier = Math.min(record.tier, lowest + config.set.maxTierGap);
    const anchor = [...list].sort(byFrequency)[0];
    const ordered = [...list].sort((a, b) => a.tier - b.tier || byFrequency(a, b));
    const id = `u-${anchor.id}`;
    for (const record of ordered) record.unit = id;
    result.push({
      id,
      anchor,
      members: ordered,
      groups: [...new Set(ordered.map((record) => record.group))],
      minTier: Math.min(...ordered.map((record) => record.tier)),
      maxTier: Math.max(...ordered.map((record) => record.tier))
    });
  }
  return result.sort((a, b) => a.minTier - b.minTier || a.maxTier - b.maxTier || byFrequency(a.anchor, b.anchor));
}

// The pool of plain words for synonym-style choices: headwords plus their one-word synonyms, by part of speech.
// A synonym inherits its owners' polarity when they agree ("?" when they do not).
function buildPool(records) {
  const pool = new Map();
  const entries = new Map();
  const add = (record, text, isHeadword) => {
    const key = `${record.pos}|${text}`;
    let entry = entries.get(key);
    if (!entry) {
      entry = { text, pos: record.pos, record: null, owners: [], pols: new Set() };
      entries.set(key, entry);
      if (!pool.has(record.pos)) pool.set(record.pos, []);
      pool.get(record.pos).push(entry);
    }
    if (isHeadword) entry.record = record;
    if (!entry.owners.includes(record)) entry.owners.push(record);
    entry.pols.add(record.pol);
  };
  for (const record of records) {
    add(record, record.id, true);
    // For "n./v." entries a synonym could belong to either sense, so only the headword joins the pool.
    if (record.multiPos) continue;
    for (const word of record.plainSyns) add(record, word, false);
  }
  for (const entry of entries.values()) entry.pol = entry.record ? entry.record.pol : entry.pols.size === 1 ? [...entry.pols][0] : "?";
  return pool;
}

export function buildVocabModel({ level, terms, notes, zipf = {}, rootsByKey = new Map(), bank, config = VOCAB_CONFIG }) {
  const records = [];
  const byId = new Map();
  for (const term of terms) {
    if (term.kind !== "vocab" || byId.has(lower(term.en))) continue;
    const record = admit(term, { level, notes, zipf, rootsByKey });
    if (!record) continue;
    records.push(record);
    byId.set(record.id, record);
  }
  // Tier = tercile of everyday frequency within the level: 1 = commonest third.
  [...records].sort(byFrequency).forEach((record, index, list) => {
    record.tier = 1 + Math.min(2, Math.floor((3 * index) / list.length));
  });
  const groups = buildGroups(records, byId, rootsByKey, config);
  const units = buildUnits(records, byId, groups, rootsByKey, config);
  const byPos = new Map();
  const rootIndex = new Map();
  for (const record of records) {
    if (!byPos.has(record.pos)) byPos.set(record.pos, []);
    byPos.get(record.pos).push(record);
    for (const key of record.roots) {
      if (!rootIndex.has(key)) rootIndex.set(key, []);
      rootIndex.get(key).push(record);
    }
  }
  return {
    level,
    records,
    byId,
    groups,
    units,
    unitById: new Map(units.map((unit) => [unit.id, unit])),
    byPos,
    rootIndex,
    pool: buildPool(records),
    rootsByKey,
    bank,
    config
  };
}

// All levels, built on demand. `termsForLevel(level)` lists the level's vocabulary entries.
export function createVocabLibrary({ glossary, termsForLevel, notes, zipf, rootsByKey, levels, config = VOCAB_CONFIG }) {
  const bank = createWordBank(glossary);
  const models = new Map();
  const model = (level) => {
    if (!models.has(level)) models.set(level, buildVocabModel({ level, terms: termsForLevel(level), notes, zipf, rootsByKey, bank, config }));
    return models.get(level);
  };
  // Sets may only be topped up from the level directly below (never from further down, never upward).
  const below = (level) => {
    const index = levels.indexOf(level);
    return index > 0 ? levels[index - 1] : null;
  };
  return { bank, config, levels, model, below };
}
