// Vocab System, part 3: sets, study sessions, the review boxes, the daily check and the weekly report.
//
//   * A set (section 3) is a fixed list of new words made of whole units (synonym groups joined by confusable
//     pairs), at most two words per root and tiers within one of each other, plus a few "guest" words that are
//     due or were recently missed. Its members never change once the set exists.
//   * Learning a set runs stages L0-L4 (section 4). Passing the sentence stage (C4) puts the set in box 0;
//     otherwise the whole set is learnt again the next day.
//   * A due set is reviewed as a whole and moves between the boxes of section 6 by the verdict of section 5.5.
//   * The daily check (5.3, 5.4) mixes missed words, due words and long-unseen "probe" words.
//   * Every answer is graded, classified (section 7) and logged with the fields of section 8.
// The state is one JSON object in the given store (this browser only). The clock and the random seed can be
// fixed, so the tests replay weeks of study in milliseconds.

import { ABILITIES, addDays, DAY_MS, dayKey, dayNumber, fnv1a, rootsFit, VOCAB_CONFIG } from "./vocab-method.mjs?v=202612140336";
import { buildItem, difficultyOf, gradeItem, orderItems, rootSpelling } from "./vocab-items.mjs?v=202612140336";
import { seededRng, shuffle } from "./word-practice.mjs?v=202612140336";

export const STATE_VERSION = 1;
// Errors that say the word is not known yet (section 7); E6 (sentence logic) and E7 (time) are not.
export const KNOWLEDGE_ERRORS = ["E1", "E2", "E3", "E4", "E5"];
export const ERROR_TYPES = ["E1", "E2", "E3", "E4", "E5", "E6", "E7"];
export const STAGES = ["L0", "L1", "L2", "L3", "L4"];

// The state lives in localStorage, which every page on the origin shares, so these caps keep it small: about
// 0.35 MB after 60 simulated days of daily study, and under 1 MB once every Middle word has been studied.
const LOG_CAP = 300;
const HISTORY_CAP = 10;
const ATTEMPT_CAP = 4;
// Abilities whose latest result each word keeps: C1 decides whether a missed sentence was a logic slip, and C1
// with C2 gives the predicted level.
const LATEST_ABILITIES = ["C1", "C2"];
const RECALL_LOOPS = 3;
const WRITE_PROMPTS = 3;
export const TEXT_CAP = 300;
const CHECK_KINDS = ["T1def", "T1syn", "T3", "T2"];
// The drill that matches a word's last mistake (section 7).
const KIND_FOR_ERROR = { E1: "T1def", E2: "T4", E3: "T2", E4: "T6", E5: "T5" };
const FREQ_WEIGHT = { 1: 1, 2: 0.7, 3: 0.4 };
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const lower = (text) => String(text ?? "").toLowerCase();
// The question type the 24-hour rule (section 5.4) looks at: both root variants are one type, T5.
const typeKey = (kind) => (kind.startsWith("T5") ? "T5" : kind);

// --- State ----------------------------------------------------------------------------------

export function emptyState() {
  return { version: STATE_VERSION, examDate: null, words: {}, sets: {}, log: [], days: {} };
}

// Per word, shared by all levels: a word studied in an Upper set is not studied again for Middle.
export function emptyWord() {
  return { set: null, attempts: [], latest: {}, lastSeen: null, lastByType: {}, misses: 0, hard: null, known0: null, recall: null };
}

function cleanWord(word) {
  return {
    ...emptyWord(),
    ...word,
    attempts: Array.isArray(word.attempts) ? word.attempts.filter(isObject).slice(-ATTEMPT_CAP) : [],
    latest: isObject(word.latest) ? Object.fromEntries(LATEST_ABILITIES.filter((ability) => isObject(word.latest[ability])).map((ability) => [ability, word.latest[ability]])) : {},
    lastByType: isObject(word.lastByType) ? word.lastByType : {},
    hard: isObject(word.hard) && Array.isArray(word.hard.plan) && Array.isArray(word.hard.done) ? word.hard : null
  };
}

function cleanSet(set) {
  return {
    tier: 1,
    createdAt: null,
    learnedAt: null,
    box: 0,
    dueAt: null,
    inSrs: false,
    passes: 0,
    reviews: 0,
    mastered: false,
    stage: "L0",
    progress: null,
    redo: null,
    ...set,
    guests: Array.isArray(set.guests) ? set.guests : [],
    levels: isObject(set.levels) ? set.levels : {},
    history: Array.isArray(set.history) ? set.history.filter(isObject).slice(-HISTORY_CAP) : []
  };
}

// Per level and calendar day: what the daily check size and the weekly report need. `abilities` and `probe` are
// [right, answered] over first answers (timeouts left out); `speed` is [right, answered, within fastMs] for T7.
const DAYS_KEPT = 60;
const wholeNumber = (value) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const wholeNumbers = (value, length) => Array.from({ length }, (_, index) => wholeNumber(Array.isArray(value) ? value[index] : 0));

function cleanDay(day) {
  return {
    newWords: wholeNumber(day.newWords),
    checkSize: wholeNumber(day.checkSize),
    checkDone: wholeNumber(day.checkDone),
    answered: wholeNumber(day.answered),
    correct: wholeNumber(day.correct),
    errors: Object.fromEntries(ERROR_TYPES.map((type) => [type, wholeNumber(day.errors?.[type])])),
    abilities: Object.fromEntries(ABILITIES.map((ability) => [ability, wholeNumbers(day.abilities?.[ability], 2)])),
    probe: wholeNumbers(day.probe, 2),
    speed: wholeNumbers(day.speed, 3)
  };
}

// Whatever the store held (nothing, an older version, a damaged value) becomes a usable state.
export function normalizeState(raw) {
  const state = emptyState();
  if (!isObject(raw) || raw.version !== STATE_VERSION) return state;
  if (typeof raw.examDate === "string" && DATE_PATTERN.test(raw.examDate)) state.examDate = raw.examDate;
  for (const [id, word] of Object.entries(isObject(raw.words) ? raw.words : {})) {
    if (isObject(word)) state.words[id] = cleanWord(word);
  }
  for (const [id, set] of Object.entries(isObject(raw.sets) ? raw.sets : {})) {
    if (isObject(set) && set.id === id && typeof set.level === "string" && Array.isArray(set.members) && set.members.length) state.sets[id] = cleanSet(set);
  }
  for (const [level, days] of Object.entries(isObject(raw.days) ? raw.days : {})) {
    if (!isObject(days)) continue;
    const kept = Object.keys(days).filter((key) => DATE_PATTERN.test(key) && isObject(days[key])).sort().slice(-DAYS_KEPT);
    state.days[level] = Object.fromEntries(kept.map((key) => [key, cleanDay(days[key])]));
  }
  if (Array.isArray(raw.log)) state.log = raw.log.filter(isObject).slice(-LOG_CAP);
  return state;
}

// --- The rules of sections 5.5 and 6 ---------------------------------------------------------------

export function intervalDays(box, config = VOCAB_CONFIG) {
  const intervals = config.srs.intervalsDays;
  return intervals[Math.max(0, Math.min(box, intervals.length - 1))];
}

// Under a day: that share of a day from now (box 0 = about four hours). A day or more: local midnight that many
// days on, so a set due "in 3 days" is ready from the start of that day whatever time it was studied.
export function dueAfter(time, days) {
  return days < 1 ? time + days * DAY_MS : addDays(time, Math.round(days));
}

// Section 6.3: the share of the word's last three answers that were knowledge errors. A word never tried counts
// as 0.3. Timeouts and sentence-logic slips are left out (they are not knowledge errors, section 7).
export function errorRate(attempts = []) {
  const graded = attempts.filter((attempt) => attempt.ok || KNOWLEDGE_ERRORS.includes(attempt.error)).slice(-3);
  if (!graded.length) return 0.3;
  return graded.filter((attempt) => !attempt.ok).length / graded.length;
}

// True when one of the word's last three graded answers was a knowledge error.
export function recentlyMissed(attempts = []) {
  return attempts.filter((attempt) => attempt.ok || KNOWLEDGE_ERRORS.includes(attempt.error)).slice(-3).some((attempt) => !attempt.ok);
}

// Section 6.3, as written.
export function wordPriority({ errorRate: rate = 0.3, overdueDays = 0, intervalDays: interval = 1, tier = 2, examDays = null }, config = VOCAB_CONFIG) {
  const overdue = Math.min(Math.max(overdueDays, 0) / Math.max(interval, 0.01), 2);
  const exam = examDays !== null && examDays >= 0 && examDays <= config.examWindowDays ? 1 : 0.5;
  return 0.35 * rate + 0.3 * overdue + 0.2 * (FREQ_WEIGHT[tier] ?? FREQ_WEIGHT[3]) + 0.15 * exam;
}

// A word becomes a probe candidate once it has been away for `probeWindowDays` days (weight 1); every further day
// adds half a point, so the longest-unseen words are the likeliest to be drawn (acceptance test 4).
export function probeWeight(daysAbsent, config = VOCAB_CONFIG) {
  const window = config.quiz.probeWindowDays;
  return daysAbsent < window ? 0 : 1 + 0.5 * (daysAbsent - window);
}

// Per ability: [right answers, answered items]. Timeouts (E7) are left out: they measure speed. A sentence-logic
// slip (E6) still counts against C4, the ability a sentence item tests.
export function abilityCounts(results) {
  const tally = Object.fromEntries(ABILITIES.map((ability) => [ability, [0, 0]]));
  for (const result of results) {
    if (!tally[result.ability] || result.error === "E7" || result.correct === null) continue;
    tally[result.ability][0] += result.correct ? 1 : 0;
    tally[result.ability][1] += 1;
  }
  return tally;
}

// Per ability: right answers / answered items, or null when no item tested it.
export function scoreAbilities(results) {
  return Object.fromEntries(Object.entries(abilityCounts(results)).map(([ability, [right, total]]) => [ability, total ? right / total : null]));
}

// Whether an ability reached its threshold; one untested does not block. Below `smallSample` items one miss is
// allowed: section 6.2 counts a review with one or two slips as a pass, which 90% of eight items would forbid.
export function meetsThreshold([right, total], threshold, config = VOCAB_CONFIG) {
  return !total || right / total >= threshold || (total < config.smallSample && total - right <= 1);
}

// Section 5.5, over the counted items about the set's own words (not guests, follow-up drills or speed items).
//   pass         every gate ability (C1, C2, C4, C5) at its threshold and no knowledge error
//   pass-errors  every gate met, but with knowledge errors: the set stays in its box (section 6.2)
//   half         C1 missed while C2, C4 and C5 are met: "knows the synonym but not the meaning"
//   fail         anything else, and any polarity reversal (+ taken for - or the other way round)
export function judgeSet(results, config = VOCAB_CONFIG) {
  const counted = results.filter((result) => result.counted && !result.guest && !result.followUp);
  const counts = abilityCounts(counted);
  const scores = scoreAbilities(counted);
  const errors = counted.filter((result) => KNOWLEDGE_ERRORS.includes(result.error)).length;
  const reversal = counted.some((result) => result.reversal);
  const met = (ability) => meetsThreshold(counts[ability], config.thresholds[ability], config);
  let verdict = "fail";
  if (reversal && config.polarityErrorIsFatal) verdict = "fail";
  else if (config.gate.every(met)) verdict = errors ? "pass-errors" : "pass";
  else if (!met("C1") && config.gate.filter((ability) => ability !== "C1").every(met)) verdict = "half";
  return { verdict, pass: verdict === "pass" || verdict === "pass-errors", scores, errors, reversal };
}

// Section 6.2: moves a reviewed set between boxes. Returns { boxBefore, boxAfter }.
//   pass         up one box; passing box 5 (the monthly check) retires the set to the probe pool
//   pass-errors  same box, due again after 0.6 of its interval
//   half         same box, due again tomorrow
//   fail         down two boxes (never below 0), no due date: tomorrow's redo of the missed items comes first
export function applyVerdict(set, verdict, time, config = VOCAB_CONFIG) {
  const boxBefore = set.box;
  const top = config.srs.intervalsDays.length - 1;
  set.redo = null;
  if (verdict === "pass") {
    set.passes += 1;
    if (set.box >= top) {
      set.mastered = true;
      set.dueAt = null;
    } else {
      set.box += 1;
      set.dueAt = dueAfter(time, intervalDays(set.box, config));
    }
  } else if (verdict === "pass-errors") {
    set.passes += 1;
    set.dueAt = dueAfter(time, intervalDays(set.box, config) * config.srs.passWithErrorsFactor);
  } else if (verdict === "half") {
    set.dueAt = addDays(time, 1);
  } else {
    set.box = Math.max(0, set.box - config.srs.failDemote);
    set.dueAt = null;
    set.redo = { kind: "redo", on: dayKey(addDays(time, 1)), items: [] };
  }
  return { boxBefore, boxAfter: set.box };
}

// The hard word's next spaced repeat, when it falls on or before today and none has been done today.
export function hardPending(word, time) {
  const hard = word?.hard;
  if (!hard) return false;
  const today = dayNumber(time);
  const next = hard.plan[hard.done.length];
  return next !== undefined && next <= today && !hard.done.some((entry) => entry.day === today);
}

// Adds a graded answer to a word's history and keeps its "hard" plan (section 6.2): two knowledge errors in a row
// mark the word hard and plan three spaced repeats (today, tomorrow, the fourth day). The first graded answer on
// or after a planned day is that repeat (one a day; the answer that made the word hard is not one of them).
// After the third repeat the word is no longer hard if that answer was right; otherwise the plan starts again
// tomorrow. Timeouts and sentence-logic slips change nothing here.
export function recordAttempt(word, attempt, time, config = VOCAB_CONFIG) {
  const record = { t: attempt.t ?? time, ok: attempt.ok };
  if (attempt.error) record.error = attempt.error;
  word.attempts = [...(word.attempts ?? []), record].slice(-ATTEMPT_CAP);
  word.lastSeen = time;
  word.lastByType = { ...word.lastByType, [attempt.kind]: time };
  if (LATEST_ABILITIES.includes(attempt.ability)) word.latest = { ...word.latest, [attempt.ability]: { ok: attempt.ok, t: time } };
  if (!attempt.ok && !KNOWLEDGE_ERRORS.includes(attempt.error)) return word;
  const today = dayNumber(time);
  const repeats = config.srs.hardRepeats;
  if (hardPending(word, time)) {
    word.hard.done.push({ day: today, ok: attempt.ok });
    if (word.hard.done.length === word.hard.plan.length) {
      if (attempt.ok) {
        word.hard = null;
        word.misses = 0;
      } else {
        word.hard = { since: time, plan: repeats.map((offset) => today + 1 + offset), done: [] };
      }
    }
  }
  word.misses = attempt.ok ? 0 : (word.misses ?? 0) + 1;
  if (!word.hard && word.misses >= config.srs.hardConsecutive) {
    word.hard = { since: time, plan: repeats.map((offset) => today + offset), done: [] };
  }
  return word;
}

// Section 5.3: 1.75 items per word learnt today (at most 60); on a day without new words, the mean size of the
// last three days' checks, at least 15.
export function dailyCheckSize(levelDays = {}, time, config = VOCAB_CONFIG) {
  const { dailyCap, newToQuizRatio, minDaily } = config.quiz;
  const fresh = levelDays[dayKey(time)]?.newWords ?? 0;
  if (fresh) return Math.min(dailyCap, Math.round(fresh * newToQuizRatio));
  const recent = [1, 2, 3].map((back) => levelDays[dayKey(addDays(time, -back))]?.checkSize ?? 0);
  return Math.min(dailyCap, Math.max(minDaily, Math.round(recent.reduce((sum, size) => sum + size, 0) / recent.length)));
}

// The drills of a mistake (section 7) and the speed items are practice: they never count toward a verdict.
const LEARNING = new Set(["learn", "relearn"]);
const FLOWS = { learn: STAGES, relearn: STAGES.slice(1), review: ["review"], redo: ["redo"], hard: ["hard"], check: ["check"] };

function weightedOrder(entries, rng) {
  const left = [...entries];
  const order = [];
  while (left.length) {
    const total = left.reduce((sum, entry) => sum + entry.weight, 0);
    let roll = rng() * total;
    let index = left.findIndex((entry) => (roll -= entry.weight) < 0);
    if (index < 0) index = left.length - 1;
    order.push(left.splice(index, 1)[0].id);
  }
  return order;
}

// --- The system ------------------------------------------------------------------------------

// `library` comes from createVocabLibrary; `store` is { read(name, fallback), write(name, value) } (the app passes
// its per-user local store). The tests fix `now` and `seed`.
export function createVocabSystem({ library, store = null, storageKey = "vocab-system-v1", now = Date.now, seed = null, config = library.config ?? VOCAB_CONFIG }) {
  let state = emptyState();
  const baseSeed = seed ?? Math.floor(Math.random() * 2 ** 32);
  let counter = 0;
  const rngFor = (label) => seededRng(fnv1a(`${baseSeed}|${label}|${(counter += 1)}`));
  // Section 3.2: 60% new words; the rest of a set's places go to missed (15%) and due (25%) words.
  const guestCaps = {
    total: config.set.size - Math.round(config.set.size * config.set.mix.new),
    error: Math.round(config.set.size * config.set.mix.error),
    due: Math.round(config.set.size * config.set.mix.due)
  };

  function reload() {
    let raw;
    try {
      raw = store?.read(storageKey, null) ?? null;
    } catch {
      raw = null;
    }
    state = normalizeState(raw);
    return state;
  }

  function save() {
    if (state.log.length > LOG_CAP) state.log = state.log.slice(-LOG_CAP);
    try {
      store?.write(storageKey, state);
    } catch {
      // Storage full or blocked: the session goes on in memory.
    }
  }

  const model = (level) => library.model(level);
  const wordOf = (id) => state.words[id] ?? null;
  const wordState = (id) => (state.words[id] ??= emptyWord());
  const setOf = (id) => state.sets[state.words[id]?.set] ?? null;
  const setsOf = (level) => Object.values(state.sets).filter((set) => set.level === level);
  const isStudied = (id) => setOf(id)?.stage === "done";
  const studiedIds = (level) => [...new Set(setsOf(level).filter((set) => set.stage === "done").flatMap((set) => set.members))];
  const isDue = (set, time) => Boolean(set) && set.stage === "done" && set.inSrs && !set.mastered && !set.redo && set.dueAt !== null && set.dueAt <= time;
  const redoReady = (set, time) => Boolean(set?.redo) && set.stage === "done" && set.redo.on <= dayKey(time);
  const hardWords = (level, time) => [...new Set(setsOf(level).flatMap((set) => set.members))].filter((id) => hardPending(wordOf(id), time));
  // A set is unsettled until a passed review lifts it out of box 0, and while it waits for a redo or a relearn.
  const unsettled = (set) => set.stage === "done" && !set.mastered && (Boolean(set.redo) || set.box === 0);

  // Why a new set has to wait, or null. Old work comes first (yesterday's redos, then the due reviews), and at
  // most `maxUnsettled` sets may be unsettled at once, so a hard patch cannot pile up more and more failing sets.
  function learnBlock(level, time) {
    const sets = setsOf(level);
    const ready = sets.filter((set) => redoReady(set, time));
    if (ready.length) return { reason: ready[0].redo.kind, count: ready.length };
    const due = sets.filter((set) => isDue(set, time)).length;
    if (due) return { reason: "review", count: due };
    const open = sets.filter(unsettled).length;
    return open >= config.set.maxUnsettled ? { reason: "unsettled", count: open } : null;
  }

  // The record a word is studied with: from the level its set took it from, else the level asked about or the one
  // below it (sets are only ever topped up from the level directly below).
  function recordFor(id, level = null) {
    if (!id) return null;
    const set = setOf(id);
    for (const candidate of [set ? set.levels[id] ?? set.level : null, level, level ? library.below(level) : null]) {
      const record = candidate ? model(candidate).byId.get(id) : null;
      if (record) return record;
    }
    return null;
  }

  const lookupFor = (level) => (id) => recordFor(id, level);

  function examDays(time = now()) {
    if (!state.examDate) return null;
    const [year, month, day] = state.examDate.split("-").map(Number);
    return dayNumber(new Date(year, month - 1, day).getTime()) - dayNumber(time);
  }

  function priorityOf(id, time) {
    const set = setOf(id);
    const overdueDays = set?.inSrs && set.dueAt !== null ? (time - set.dueAt) / DAY_MS : 0;
    return wordPriority({
      errorRate: errorRate(wordOf(id)?.attempts),
      overdueDays,
      intervalDays: intervalDays(set?.box ?? 0, config),
      tier: recordFor(id)?.tier ?? 2,
      examDays: examDays(time)
    }, config);
  }

  // Highest priority first; the cache keeps one sort from recomputing a word's priority.
  function priorityOrder(time) {
    const cache = new Map();
    const priority = (id) => {
      if (!cache.has(id)) cache.set(id, priorityOf(id, time));
      return cache.get(id);
    };
    return (a, b) => priority(b) - priority(a) || a.localeCompare(b);
  }

  const setPriority = (set, time) => set.members.reduce((sum, id) => sum + priorityOf(id, time), 0) / set.members.length;

  // --- Sets (section 3) ---------------------------------------------------------------------

  // Words that join a new set for another look: hard words with a repeat due (always), then up to 15% recently
  // missed and 25% due words, by priority, none of them bringing a root to a third word.
  function pickGuests(level, time) {
    const ids = studiedIds(level);
    const order = priorityOrder(time);
    const rootsByKey = model(level).rootsByKey;
    const chosen = ids.filter((id) => hardPending(wordOf(id), time)).sort(order).slice(0, guestCaps.total);
    const add = (candidates, cap) => {
      let added = 0;
      for (const id of candidates.sort(order)) {
        if (added >= cap || chosen.length >= guestCaps.total) break;
        if (chosen.includes(id)) continue;
        const record = recordFor(id, level);
        const others = chosen.map((other) => recordFor(other, level)).filter(Boolean);
        if (!record || !rootsFit(others, [record], rootsByKey, config.set.maxSameRoot)) continue;
        chosen.push(id);
        added += 1;
      }
    };
    add(ids.filter((id) => recentlyMissed(wordOf(id)?.attempts)), guestCaps.error);
    add(ids.filter((id) => isDue(setOf(id), time)), guestCaps.due);
    return chosen;
  }

  // The next set of a level, not yet saved (the Today panel shows it; starting it saves it). It starts from the
  // first unit not yet studied and adds whole units, those holding a confusable partner of a member first, while
  // the tiers stay within one of each other and no unit brings a root to a third word. A set still short of 20
  // words is topped up from the level below; at the very end of the word list a smaller set is accepted.
  function planSet(level, time = now()) {
    const levelModel = model(level);
    const taken = new Set();
    const fresh = (unit) => unit.members.filter((record) => !wordOf(record.id)?.set && !taken.has(record.id));
    const seedUnit = levelModel.units.find((unit) => fresh(unit).length);
    if (!seedUnit) return null;
    const { rootsByKey } = levelModel;
    const limit = config.set.maxSameRoot;
    // The first unit is taken whole. A guest that would bring one of its roots to a third word gives up its place,
    // unless it is a hard word: those always join (sections 3.2 and 3.3).
    const seedRecords = fresh(seedUnit);
    const guestRecords = [];
    for (const id of pickGuests(level, time)) {
      const record = recordFor(id, level);
      if (record && (hardPending(wordOf(id), time) || rootsFit([...seedRecords, ...guestRecords], [record], rootsByKey, limit))) guestRecords.push(record);
    }
    const guests = guestRecords.map((record) => record.id);
    for (const id of guests) taken.add(id);
    const target = Math.max(1, config.set.size - guests.length);
    const max = Math.max(target, config.set.max - guests.length);
    const min = Math.max(1, config.set.min - guests.length);
    const members = [];
    const levels = {};
    const accepts = (records, sameLevel) => {
      if (!records.length || members.length + records.length > max) return false;
      if (sameLevel) {
        const tiers = [...members, ...records].map((record) => record.tier);
        if (Math.max(...tiers) - Math.min(...tiers) > config.set.maxTierGap) return false;
      }
      return rootsFit([...members, ...guestRecords], records, rootsByKey, limit);
    };
    const take = (records, fromLevel) => {
      for (const record of records) {
        members.push(record);
        taken.add(record.id);
        if (fromLevel !== level) levels[record.id] = fromLevel;
      }
    };
    take(seedRecords, level);
    while (members.length < target) {
      const partners = new Set(members.flatMap((record) => record.conf));
      const low = Math.min(...members.map((record) => record.tier));
      const high = Math.max(...members.map((record) => record.tier));
      let best = null;
      let bestRank = Infinity;
      for (const [index, unit] of levelModel.units.entries()) {
        const records = fresh(unit);
        if (!accepts(records, true)) continue;
        const rank = (records.some((record) => partners.has(record.id)) ? 0 : 2) + (unit.minTier >= low && unit.maxTier <= high ? 0 : 1);
        if (rank * 1e6 + index < bestRank) {
          best = records;
          bestRank = rank * 1e6 + index;
        }
        if (rank === 0) break;
      }
      if (!best) break;
      take(best, level);
    }
    const lowerLevel = library.below(level);
    if (members.length < min && lowerLevel) {
      for (const unit of model(lowerLevel).units) {
        if (members.length >= target) break;
        const records = fresh(unit);
        if (accepts(records, false)) take(records, lowerLevel);
      }
    }
    const tier = seedUnit.minTier;
    let id = `s-${level}-t${tier}-${fnv1a(`${level}|${tier}|${seedUnit.anchor.id}`).toString(36)}`;
    while (state.sets[id]) id += "x";
    return { id, level, tier, members: members.map((record) => record.id), records: members, levels, guests };
  }

  function createSet(plan, time) {
    const set = cleanSet({ id: plan.id, level: plan.level, tier: plan.tier, members: plan.members, levels: plan.levels, guests: plan.guests, createdAt: time });
    state.sets[set.id] = set;
    for (const id of set.members) wordState(id).set = set.id;
    return set;
  }

  // --- The steps of a session ----------------------------------------------------------------

  const itemStep = (built, extra = {}) => ({ type: "item", word: built.word, item: built, ...extra });

  function partnerFor(record, level) {
    for (const id of record.conf) {
      const other = isStudied(id) ? recordFor(id, level) : null;
      if (other) return other;
    }
    return null;
  }

  // The first of `kinds` that builds for the record; "T6" pairs it with `partner` or a confusable word already studied.
  function make(rng, record, kinds, level, partner = null) {
    for (const kind of kinds) {
      const other = kind === "T6" ? partner ?? partnerFor(record, level) : null;
      if (kind === "T6" && !other) continue;
      const built = buildItem({ model: model(record.level), rng }, record, kind, other);
      if (built) return built;
    }
    return null;
  }

  // Confusable pairs (T6) among `records`, or between a record and a partner studied before.
  function pairsFor(records, level) {
    const ids = new Set(records.map((record) => record.id));
    const pairs = new Map();
    for (const record of records) {
      for (const id of record.conf) {
        if (!ids.has(id) && !isStudied(id)) continue;
        const other = recordFor(id, level);
        const key = [record.id, id].sort().join("|");
        if (other && !pairs.has(key)) pairs.set(key, [record, other]);
      }
    }
    return [...pairs.values()];
  }

  // True when the word had a question of this type in the last 24 hours (section 5.4).
  const usedRecently = (id, kind, time) => (wordOf(id)?.lastByType?.[typeKey(kind)] ?? 0) > time - config.quiz.sameTypeHours * 3600000;
  // The kinds in their given order, those the word had in the last 24 hours moved to the end.
  const freshFirst = (id, kinds, time) => [...kinds.filter((kind) => !usedRecently(id, kind, time)), ...kinds.filter((kind) => usedRecently(id, kind, time))];

  // Item kinds for a word, best first: the drill for its latest knowledge error (section 7), then the kinds it has
  // gone longest without. Kinds it had in the last 24 hours come last, or not at all when `strict`.
  function kindsFor(id, time, { drill = true, strict = false } = {}) {
    const word = wordOf(id);
    const seen = (kind) => word?.lastByType?.[typeKey(kind)] ?? 0;
    const rotation = [...CHECK_KINDS].sort((a, b) => seen(a) - seen(b));
    const lastError = drill && recentlyMissed(word?.attempts) ? [...word.attempts].reverse().find((attempt) => KNOWLEDGE_ERRORS.includes(attempt.error))?.error : null;
    const kinds = freshFirst(id, [...new Set([...(lastError ? [KIND_FOR_ERROR[lastError]] : []), ...rotation])], time);
    return strict ? kinds.filter((kind) => !usedRecently(id, kind, time)) : kinds;
  }

  // Section 5.4: no synonym group twice in a row, roots three places apart, difficulties interleaved.
  function ordered(steps, level) {
    if (steps.length < 2) return steps;
    const byItem = new Map(steps.map((step) => [step.item, step]));
    return orderItems(steps.map((step) => step.item), { lookup: lookupFor(level), rootsByKey: model(level).rootsByKey, rootGap: config.quiz.rootGap })
      .map((built) => byItem.get(built));
  }

  function stageSteps(session, stage, time) {
    const { level, rng } = session;
    const set = state.sets[session.setId] ?? null;
    const members = set ? set.members.map((id) => recordFor(id, level)).filter(Boolean) : [];
    const guests = set ? set.guests.map((id) => recordFor(id, level)).filter(Boolean) : [];
    const pairSteps = () => pairsFor(members, level).map(([a, b]) => make(rng, a, ["T6"], level, b)).filter(Boolean).map((built) => itemStep(built));
    switch (stage) {
      case "L0":
        return members.map((record) => ({ type: "known", word: record.id }));
      case "L1": {
        const cards = members.filter((record) => session.kind === "relearn" || wordOf(record.id)?.known0 !== true);
        const extra = guests.filter((record) => hardPending(wordOf(record.id), time) || recentlyMissed(wordOf(record.id)?.attempts));
        return [
          ...cards.map((record) => ({ type: "card", word: record.id, reason: "learn" })),
          ...extra.map((record) => ({ type: "card", word: record.id, reason: "guest", guest: true }))
        ];
      }
      case "L2":
        return members.map((record) => ({ type: "recall", word: record.id, loop: 0 }));
      case "L3": {
        // Telling words apart: synonym-group items (T2, else T1syn), connotation, word parts, the confusable
        // pairs, and one item on each guest word.
        const steps = [];
        members.forEach((record, index) => {
          for (const kinds of [index % 2 ? ["T1syn", "T2"] : ["T2", "T1syn"], ["T4"], ["T5"]]) {
            const built = make(rng, record, kinds, level);
            if (built) steps.push(itemStep(built));
          }
        });
        steps.push(...pairSteps());
        for (const record of guests) {
          const built = make(rng, record, kindsFor(record.id, time), level);
          if (built) steps.push(itemStep(built, { guest: true }));
        }
        return ordered(steps, level);
      }
      case "L4": {
        const steps = members.map((record) => make(rng, record, ["T3"], level)).filter(Boolean).map((built) => itemStep(built));
        const writes = shuffle(members, rng).slice(0, WRITE_PROMPTS).map((record) => buildItem({ model: model(record.level), rng }, record, "T8")).filter(Boolean).map((built) => itemStep(built));
        return [...ordered(steps, level), ...writes];
      }
      case "review": {
        // One item per word, the abilities taking turns (meaning C1, synonym C2, sentence C4) and moving on one place
        // at each review, then the confusable pairs. A type the word had in the last 24 hours is used only when no
        // other can be made: at the box-0 review, four hours after learning, that leaves meaning and synonym items.
        // A pair tested in the last 24 hours waits for the next review.
        const steps = [];
        members.forEach((record, index) => {
          const synonym = ["T2", "T1syn"].sort((a, b) => (wordOf(record.id)?.lastByType?.[a] ?? 0) - (wordOf(record.id)?.lastByType?.[b] ?? 0));
          const turns = [["T1def"], synonym, ["T3"]];
          const first = (index + set.reviews) % turns.length;
          const kinds = turns.map((_, offset) => turns[(first + offset) % turns.length]).flat();
          const built = make(rng, record, freshFirst(record.id, kinds, time), level);
          if (built) steps.push(itemStep(built));
        });
        const pairs = pairsFor(members, level).filter((pair) => pair.every((record) => !usedRecently(record.id, "T6", time)));
        steps.push(...pairs.map(([a, b]) => make(rng, a, ["T6"], level, b)).filter(Boolean).map((built) => itemStep(built)));
        return ordered(steps, level);
      }
      case "redo": {
        // The day after a failed review: the missed items again, then a speed round over the whole set (6.2).
        const steps = (set.redo?.items ?? []).map((entry) => {
          const record = recordFor(entry.word, level);
          return record ? make(rng, record, [entry.kind], level, recordFor(entry.partner, level)) : null;
        }).filter(Boolean).map((built) => itemStep(built));
        const speed = members.map((record) => make(rng, record, ["T7"], level)).filter(Boolean).map((built) => itemStep(built));
        return [...ordered(steps, level), ...ordered(speed, level)];
      }
      case "hard": {
        const steps = hardWords(level, time).map((id) => recordFor(id, level)).filter(Boolean)
          .map((record) => make(rng, record, kindsFor(record.id, time), level)).filter(Boolean).map((built) => itemStep(built));
        return ordered(steps, level);
      }
      case "check":
        return checkSteps(session, time);
      default:
        return [];
    }
  }

  // --- The daily check (sections 5.3 and 5.4) -------------------------------------------------------

  // Probe candidates: words of sets that passed at least two reviews, away for 7 days or more.
  function probeWeightOf(id, time) {
    const set = setOf(id);
    const word = wordOf(id);
    if (!set || !(set.passes >= 2 || set.mastered) || !word?.lastSeen) return 0;
    return probeWeight(dayNumber(time) - dayNumber(word.lastSeen), config);
  }

  // error: hard words, then words missed in their last three answers; due: words of due sets; probe: the rest
  // of the long-unseen words. Each studied word of the level is in one pool at most.
  function checkPools(level, time) {
    const ids = studiedIds(level);
    const order = priorityOrder(time);
    const error = [...ids.filter((id) => wordOf(id)?.hard).sort(order), ...ids.filter((id) => !wordOf(id)?.hard && recentlyMissed(wordOf(id)?.attempts)).sort(order)];
    const taken = new Set(error);
    const due = ids.filter((id) => !taken.has(id) && isDue(setOf(id), time)).sort(order);
    for (const id of due) taken.add(id);
    const probe = ids.filter((id) => !taken.has(id)).map((id) => ({ id, weight: probeWeightOf(id, time) })).filter((entry) => entry.weight > 0);
    return { error, due, probe };
  }

  function rightTexts(question) {
    if (!CHECK_KINDS.includes(question.base ?? question.kind)) return [];
    const keys = question.type === "T2" ? question.answers : [question.answer];
    return keys.map((key) => lower(question.choices[key].text));
  }

  function checkSteps(session, time) {
    const { level, rng } = session;
    const { quiz } = config;
    const size = dailyCheckSize(state.days[level], time, config);
    const pools = checkPools(level, time);
    // With no missed words, the error pool's share goes 3 : 1 to the due and probe pools.
    const weights = pools.error.length ? quiz.poolWeight : { error: 0, due: quiz.poolWeight.due + quiz.poolWeight.error * 0.75, probe: quiz.poolWeight.probe + quiz.poolWeight.error * 0.25 };
    const quota = { error: Math.round(size * weights.error), due: Math.round(size * weights.due) };
    quota.probe = Math.max(0, size - quota.error - quota.due);
    const lists = { error: pools.error, due: pools.due, probe: weightedOrder(pools.probe, rng) };
    const names = ["error", "due", "probe"];
    // Each pool fills its share; places a short pool leaves go to the others; then words get a second item.
    const queue = [
      ...names.flatMap((name) => lists[name].slice(0, quota[name]).map((id) => ({ id, pool: name }))),
      ...names.flatMap((name) => lists[name].slice(quota[name]).map((id) => ({ id, pool: name }))),
      ...names.flatMap((name) => lists[name].map((id) => ({ id, pool: name })))
    ];
    const perWord = new Map();
    const perGroup = new Map();
    const kindsUsed = new Map();
    const answers = new Set();
    const want = Object.fromEntries(Object.entries(quiz.difficultyMix).map(([level, share]) => [level, size * share]));
    const have = { easy: 0, mid: 0, hard: 0 };
    const groupsOf = (built) => built.words.map((id) => recordFor(id, level)?.group).filter(Boolean);
    const fitsCaps = (built) => built.words.every((id) => (perWord.get(id) ?? 0) < quiz.maxItemsPerWord)
      && groupsOf(built).every((group) => (perGroup.get(group) ?? 0) < quiz.maxPerGroup);
    const clashes = (built) => rightTexts(built).some((text) => answers.has(text));
    const steps = [];
    for (const entry of queue) {
      if (steps.length >= size) break;
      const record = recordFor(entry.id, level);
      if (!record || (perWord.get(record.id) ?? 0) >= quiz.maxItemsPerWord || (perGroup.get(record.group) ?? 0) >= quiz.maxPerGroup) continue;
      const used = kindsUsed.get(record.id) ?? new Set();
      let kinds = kindsFor(record.id, time, { drill: entry.pool === "error", strict: true }).filter((kind) => !used.has(kind));
      if (entry.pool !== "error") {
        const deficit = (kind) => want[difficultyOf(kind.slice(0, 2), record.tier)] - have[difficultyOf(kind.slice(0, 2), record.tier)];
        kinds = [...kinds].sort((a, b) => deficit(b) - deficit(a));
      }
      let chosen = null;
      for (const kind of kinds) {
        for (let attempt = 0; attempt < 3 && !chosen; attempt += 1) {
          const built = make(rng, record, [kind], level);
          if (!built || !fitsCaps(built)) break;
          if (!clashes(built)) chosen = built;
        }
        if (chosen) break;
      }
      if (!chosen) continue;
      steps.push(itemStep(chosen, { probe: entry.pool === "probe", pool: entry.pool }));
      for (const id of chosen.words) perWord.set(id, (perWord.get(id) ?? 0) + 1);
      for (const group of groupsOf(chosen)) perGroup.set(group, (perGroup.get(group) ?? 0) + 1);
      for (const text of rightTexts(chosen)) answers.add(text);
      kindsUsed.set(record.id, used.add(chosen.kind));
      have[chosen.difficulty] += 1;
    }
    // At most 30% of the check may be answerable by connotation alone: rebuild the extra ones, else drop them.
    while (steps.filter((step) => step.item.eliminable).length > Math.floor(quiz.eliminableMax * steps.length)) {
      const index = steps.findLastIndex((step) => step.item.eliminable);
      const old = steps[index];
      for (const text of rightTexts(old.item)) answers.delete(text);
      const record = recordFor(old.item.word, level);
      let replacement = null;
      for (let attempt = 0; attempt < 3 && !replacement; attempt += 1) {
        const built = make(rng, record, [old.item.kind], level);
        if (built && !built.eliminable && !clashes(built)) replacement = built;
      }
      if (replacement) {
        steps[index] = { ...old, item: replacement };
        for (const text of rightTexts(replacement)) answers.add(text);
      } else {
        steps.splice(index, 1);
      }
    }
    return ordered(steps, level);
  }

  // --- Answering ------------------------------------------------------------------------------

  // Whether the student knew the word's meaning at the time (latest meaning item, or the self-test if newer):
  // a missed sentence is then a logic slip (E6) rather than an unknown word (E1).
  function knowsMeaning(id) {
    const word = wordOf(id);
    const latest = word?.latest?.C1;
    const recall = word?.recall;
    if (latest && (!recall || latest.t >= recall.t)) return latest.ok === true;
    return recall?.ok === true;
  }

  function chosenText(question, response) {
    if (question.type === "T8") return String(response.text ?? "").slice(0, TEXT_CAP);
    const text = (index) => question.choices[index]?.text ?? null;
    if (Array.isArray(response.choice)) return response.choice.map(text);
    return Number.isInteger(response.choice) ? text(response.choice) : null;
  }

  const sessionWords = (session) => [...new Set(session.queue.filter((entry) => entry.type === "item" && !entry.followUp).flatMap((entry) => entry.item.words))];

  // Section 7: what a mistake brings up, once per word per session. Cards come next; drills join the end of the
  // stage and never count.
  //   E1 the card again                     E2 the card with its connotation marked, and three connotation items
  //   E3 the card with its synonym group, and two pick-two items    E4 both cards, and the pair again
  //   E5 the card with its word parts and words sharing the root    E6, E7 nothing: logic and speed, not words
  function followUp(session, entry, grade) {
    const { item } = entry;
    const key = item.words.join("|");
    if (!KNOWLEDGE_ERRORS.includes(grade.error) || session.followed.has(key)) return;
    session.followed.add(key);
    const { level, rng } = session;
    const records = item.words.map((id) => recordFor(id, level)).filter(Boolean);
    if (!records.length) return;
    const [record] = records;
    const cards = (grade.error === "E4" ? records : [record]).map((other) => ({ type: "card", word: other.id, reason: grade.error, followUp: true }));
    const others = shuffle(sessionWords(session).filter((id) => !item.words.includes(id)), rng).map((id) => recordFor(id, level)).filter(Boolean);
    const drills = [];
    if (grade.error === "E2") {
      drills.push(make(rng, record, ["T4"], level), ...others.slice(0, 2).map((other) => make(rng, other, ["T4"], level)));
    } else if (grade.error === "E3") {
      const mate = (model(record.level).groups.get(record.group) ?? []).find((other) => other !== record) ?? others[0];
      drills.push(make(rng, record, ["T2", "T1syn"], level), mate ? make(rng, mate, ["T2", "T1syn"], level) : null);
    } else if (grade.error === "E4" && records.length === 2) {
      drills.push(make(rng, records[0], ["T6"], level, records[1]));
    }
    session.queue.splice(session.index + 1, 0, ...cards);
    session.queue.push(...drills.filter(Boolean).map((drill) => itemStep(drill, { followUp: true })));
  }

  function answerItem(session, entry, response, time) {
    const { item } = entry;
    const grade = gradeItem(item, response, { knowsMeaning, fastMs: config.items.fastMs });
    const ability = item.ability ?? item.baseAbility ?? null;
    const counted = Boolean(item.counted) && !entry.followUp;
    session.results.push({
      stage: session.stage,
      itemId: item.id,
      kind: item.kind,
      base: item.base ?? null,
      ability,
      words: item.words,
      correct: grade.correct,
      error: grade.error,
      reversal: grade.reversal,
      latencyMs: grade.latencyMs,
      counted,
      guest: Boolean(entry.guest),
      followUp: Boolean(entry.followUp),
      probe: Boolean(entry.probe)
    });
    state.log.push({
      t: time,
      item_id: item.id,
      word_id: item.words.join("|"),
      quiz_type: item.kind,
      latency_ms: grade.latencyMs,
      chosen_option: chosenText(item, response),
      correct: grade.correct,
      error_type: grade.error,
      session_id: session.id,
      kind: session.kind,
      level: session.level,
      ability,
      probe: Boolean(entry.probe),
      counted,
      follow_up: Boolean(entry.followUp)
    });
    countAnswer(session, entry, item, grade, { ability, counted }, time);
    // Drills straight after a card show nothing about memory, so only first answers reach the word's history.
    // Speed items (T7) are their own type and leave the per-ability "latest" results alone (section 5.1).
    if (grade.correct !== null && !entry.followUp) {
      for (const id of item.words) recordAttempt(wordState(id), { t: time, ok: grade.correct, kind: typeKey(item.kind), ability: item.ability ?? null, error: grade.error }, time, config);
      if (!grade.correct) followUp(session, entry, grade);
    }
    entry.grade = grade;
    save();
    return { ...grade, answer: item.answers ?? item.answer ?? null };
  }

  // `response`: { known } for an L0 step, { recalled } for an L2 self-test, { choice, latencyMs, timedOut } for an
  // item ({ text } for a written one). Returns the grade of an item, null when the step was already answered.
  function respond(session, response = {}) {
    const entry = session?.queue[session.index];
    if (!entry || session.done || entry.answered) return null;
    const time = now();
    entry.answered = true;
    if (entry.type === "known") {
      wordState(entry.word).known0 = Boolean(response.known);
      save();
      return {};
    }
    if (entry.type === "recall") {
      const recalled = Boolean(response.recalled);
      wordState(entry.word).recall = { t: time, ok: recalled };
      if (entry.loop === 0) session.recallFirst.set(entry.word, recalled);
      // "Wrong: back to L1" (section 4): the card again, and the self-test again at the end of the stage.
      if (!recalled && entry.loop < RECALL_LOOPS) {
        session.queue.splice(session.index + 1, 0, { type: "card", word: entry.word, reason: "recall" });
        session.queue.push({ type: "recall", word: entry.word, loop: entry.loop + 1 });
      }
      save();
      return { recalled };
    }
    if (entry.type === "item") return answerItem(session, entry, response, time);
    return {};
  }

  // --- Stages and the end of a session ------------------------------------------------------------

  let sessionCount = 0;
  function newSession(kind, level, setId = null) {
    sessionCount += 1;
    const time = now();
    return {
      id: `${kind}-${time.toString(36)}-${sessionCount}`,
      kind,
      level,
      setId,
      stage: null,
      queue: [],
      index: 0,
      planned: 0,
      results: [],
      followed: new Set(),
      recallFirst: new Map(),
      startedAt: time,
      done: false,
      summary: null,
      rng: rngFor(`${kind}|${level}|${setId}`)
    };
  }

  function enter(session, stage) {
    session.stage = stage;
    session.queue = stageSteps(session, stage, now());
    session.index = 0;
    session.planned = session.queue.length;
    const set = state.sets[session.setId];
    if (set && LEARNING.has(session.kind)) {
      set.stage = stage;
      save();
    }
  }

  // A finished stage of a learning run is kept, so a run left halfway resumes at the stage where it stopped.
  function close(session) {
    const set = state.sets[session.setId];
    if (!set?.progress || !LEARNING.has(session.kind)) return;
    set.progress.results.push(...session.results.filter((result) => result.stage === session.stage));
    if (session.stage === "L2" && session.recallFirst.size) {
      const first = [...session.recallFirst.values()];
      set.progress.recall = first.filter(Boolean).length / first.length;
    }
  }

  function settle(session) {
    while (!session.done && session.index >= session.queue.length) {
      close(session);
      const flow = FLOWS[session.kind];
      const next = flow[flow.indexOf(session.stage) + 1];
      if (next) enter(session, next);
      else finish(session);
    }
  }

  const current = (session) => (session && !session.done ? session.queue[session.index] ?? null : null);

  function advance(session) {
    if (!session || session.done) return null;
    session.index += 1;
    settle(session);
    return current(session);
  }

  function levelDay(level, time) {
    const days = (state.days[level] ??= {});
    const day = (days[dayKey(time)] ??= cleanDay({}));
    for (const key of Object.keys(days).sort().slice(0, -DAYS_KEPT)) delete days[key];
    return day;
  }

  // The day's totals behind the weekly report; the raw log keeps only the latest answers (section 8).
  function countAnswer(session, entry, item, grade, { ability, counted }, time) {
    if (grade.correct === null) return;
    const day = levelDay(session.level, time);
    const add = (pair, ok) => {
      pair[0] += ok ? 1 : 0;
      pair[1] += 1;
    };
    day.answered += 1;
    day.correct += grade.correct ? 1 : 0;
    if (entry.followUp) return;
    if (grade.error) day.errors[grade.error] += 1;
    if (item.kind === "T7") {
      add(day.speed, grade.correct);
      day.speed[2] += grade.latencyMs !== null && grade.latencyMs < config.items.fastMs ? 1 : 0;
    }
    if (grade.error === "E7") return;
    if (counted && day.abilities[ability]) add(day.abilities[ability], grade.correct);
    if (entry.probe) add(day.probe, grade.correct);
  }

  const ownResults = (results) => results.filter((result) => result.counted && !result.guest && !result.followUp);
  const knowledgeErrors = (results) => results.filter((result) => KNOWLEDGE_ERRORS.includes(result.error)).length;

  // Section 4: the sentence stage decides. C4 met (or no sentence item could be made): box 0, first review about
  // four hours later. Otherwise the set stays out of the boxes and is learnt again, whole, tomorrow.
  function finishLearning(session, set, time) {
    const results = ownResults(set.progress?.results ?? session.results);
    const scores = scoreAbilities(results);
    const passed = scores.C4 === null || scores.C4 >= config.thresholds.C4;
    const boxBefore = set.box;
    const recall = set.progress?.recall ?? null;
    if (!set.learnedAt) levelDay(set.level, time).newWords += set.members.length;
    set.learnedAt ??= time;
    set.stage = "done";
    set.progress = null;
    set.inSrs = passed;
    set.box = 0;
    set.dueAt = passed ? dueAfter(time, intervalDays(0, config)) : null;
    set.redo = passed ? null : { kind: "relearn", on: dayKey(addDays(time, 1)), items: [] };
    return { t: time, session_id: session.id, kind: session.kind, verdict: passed ? "learnt" : "relearn", pass: passed, scores, errors: knowledgeErrors(results), reversal: results.some((result) => result.reversal), box_before: boxBefore, box_after: set.box, recall };
  }

  function finishReview(session, set, time) {
    const judged = judgeSet(session.results, config);
    const { boxBefore, boxAfter } = applyVerdict(set, judged.verdict, time, config);
    set.reviews += 1;
    if (set.redo) {
      const missed = new Map();
      for (const result of ownResults(session.results)) {
        if (result.correct === false) missed.set(result.itemId, { kind: result.kind, word: result.words[0], partner: result.words[1] ?? null });
      }
      set.redo.items = [...missed.values()];
    }
    return { t: time, session_id: session.id, kind: "review", verdict: judged.verdict, pass: judged.pass, scores: judged.scores, errors: judged.errors, reversal: judged.reversal, box_before: boxBefore, box_after: boxAfter };
  }

  // After the redo the set takes up its (lowered) box again.
  function finishRedo(session, set, time) {
    const results = session.results.filter((result) => result.correct !== null && !result.followUp);
    set.redo = null;
    set.dueAt = dueAfter(time, intervalDays(set.box, config));
    return { t: time, session_id: session.id, kind: "redo", verdict: "redo", pass: null, scores: scoreAbilities(results), errors: knowledgeErrors(results), reversal: results.some((result) => result.reversal), box_before: set.box, box_after: set.box };
  }

  function finish(session) {
    const time = now();
    session.done = true;
    const set = state.sets[session.setId] ?? null;
    let entry = null;
    if (set && LEARNING.has(session.kind)) entry = finishLearning(session, set, time);
    else if (set && session.kind === "review") entry = finishReview(session, set, time);
    else if (set && session.kind === "redo") entry = finishRedo(session, set, time);
    else if (session.kind === "check") {
      const day = levelDay(session.level, time);
      day.checkSize += session.planned;
      day.checkDone += 1;
    }
    if (entry) {
      const scores = Object.fromEntries(Object.entries(entry.scores).map(([ability, score]) => [ability, score === null ? null : Math.round(score * 1000) / 1000]));
      set.history = [...set.history, { ...entry, scores }].slice(-HISTORY_CAP);
    }
    const graded = session.results.filter((result) => result.correct !== null && !result.followUp);
    session.summary = {
      kind: session.kind,
      level: session.level,
      setId: session.setId,
      answered: graded.length,
      correct: graded.filter((result) => result.correct).length,
      errors: Object.fromEntries(ERROR_TYPES.map((type) => [type, graded.filter((result) => result.error === type).length])),
      written: session.results.filter((result) => result.correct === null).length,
      verdict: entry?.verdict ?? null,
      scores: entry?.scores ?? scoreAbilities(graded),
      boxBefore: entry?.box_before ?? null,
      boxAfter: entry?.box_after ?? null,
      recall: entry?.recall ?? null,
      dueAt: set?.dueAt ?? null,
      mastered: Boolean(set?.mastered),
      redo: set?.redo ? { kind: set.redo.kind, on: set.redo.on } : null
    };
    save();
  }

  function run(session, stage) {
    enter(session, stage);
    if (!session.queue.length && !LEARNING.has(session.kind)) return null;
    settle(session);
    return session;
  }

  // Starts a task of the Today panel: "learn" (the set in progress, else a new set unless older work has to come
  // first), "relearn", "review", "redo", "hard" or "check". Returns null when there is nothing to do.
  function start(level, task, { setId = null } = {}) {
    const time = now();
    const pickSet = (test, order = null) => {
      const named = setId ? state.sets[setId] : null;
      if (named) return named.level === level && test(named) ? named : null;
      const list = setsOf(level).filter(test);
      return (order ? list.sort(order) : list)[0] ?? null;
    };
    if (task === "learn") {
      let set = pickSet((candidate) => candidate.stage !== "done");
      if (!set) {
        const plan = learnBlock(level, time) ? null : planSet(level, time);
        if (!plan) return null;
        set = createSet(plan, time);
      }
      set.progress ??= { kind: "learn", results: [], recall: null };
      return run(newSession(set.progress.kind, level, set.id), set.stage === "done" ? "L0" : set.stage);
    }
    if (task === "relearn") {
      const set = pickSet((candidate) => candidate.redo?.kind === "relearn" && redoReady(candidate, time));
      if (!set) return null;
      set.progress = { kind: "relearn", results: [], recall: null };
      return run(newSession("relearn", level, set.id), "L1");
    }
    if (task === "review") {
      const set = pickSet((candidate) => isDue(candidate, time), (a, b) => setPriority(b, time) - setPriority(a, time));
      return set ? run(newSession("review", level, set.id), "review") : null;
    }
    if (task === "redo") {
      const set = pickSet((candidate) => candidate.redo?.kind === "redo" && redoReady(candidate, time));
      return set ? run(newSession("redo", level, set.id), "redo") : null;
    }
    if (task === "hard" || task === "check") return run(newSession(task, level), task);
    return null;
  }

  // --- The Today panel ---------------------------------------------------------------------------

  function brief(set) {
    return {
      id: set.id,
      level: set.level,
      tier: set.tier,
      size: set.members.length,
      words: set.members.map((id) => recordFor(id, set.level)?.en ?? id),
      box: set.box,
      dueAt: set.dueAt,
      stage: set.stage,
      passes: set.passes,
      mastered: set.mastered,
      inSrs: set.inSrs,
      redo: set.redo ? { kind: set.redo.kind, on: set.redo.on, items: set.redo.items.length } : null
    };
  }

  const preview = (tier, records, guests, levels) => ({ tier, count: records.length, words: records.map((record) => record.en), guests: guests.length, borrowed: Object.keys(levels).length });

  // What the level offers today, in the order of section 9: yesterday's redos, due reviews, the next set (or the
  // one left halfway), the daily check and the hard words.
  function today(level) {
    const time = now();
    const sets = setsOf(level);
    const done = sets.filter((set) => set.stage === "done");
    const open = sets.find((set) => set.stage !== "done") ?? null;
    let learn = null;
    if (open) {
      const records = open.members.map((id) => recordFor(id, level)).filter(Boolean);
      learn = { setId: open.id, stage: open.stage, kind: open.progress?.kind ?? "learn", resume: true, blocked: null, preview: preview(open.tier, records, open.guests, open.levels) };
    } else {
      const plan = planSet(level, time);
      if (plan) learn = { setId: null, stage: "L0", kind: "learn", resume: false, blocked: learnBlock(level, time), preview: preview(plan.tier, plan.records, plan.guests, plan.levels) };
    }
    const pools = checkPools(level, time);
    // The check as it would be built now (no state changes; its own random stream), so the panel can say how many
    // items are ready: words tested in every check type during the last 24 hours have to wait (section 5.4).
    const ready = checkSteps({ level, rng: seededRng(fnv1a(`${baseSeed}|preview|${level}|${time}`)) }, time).length;
    const hard = hardWords(level, time);
    const upcoming = done.filter((set) => set.inSrs && !set.mastered && !set.redo && set.dueAt !== null && set.dueAt > time).map((set) => set.dueAt);
    return {
      level,
      examDate: state.examDate,
      examDays: examDays(time),
      tasks: {
        redo: done.filter((set) => redoReady(set, time)).map(brief),
        review: done.filter((set) => isDue(set, time)).sort((a, b) => setPriority(b, time) - setPriority(a, time)).map(brief),
        learn,
        check: {
          size: dailyCheckSize(state.days[level], time, config),
          ready,
          done: state.days[level]?.[dayKey(time)]?.checkDone ?? 0,
          words: pools.error.length + pools.due.length + pools.probe.length,
          pools: { error: pools.error.length, due: pools.due.length, probe: pools.probe.length }
        },
        hard: { count: hard.length, words: hard.map((id) => recordFor(id, level)?.en ?? id) }
      },
      waiting: done.filter((set) => set.redo && !redoReady(set, time)).map(brief),
      nextDueAt: upcoming.length ? Math.min(...upcoming) : null,
      totals: {
        sets: sets.length,
        studied: studiedIds(level).length,
        bank: model(level).records.length,
        mastered: done.filter((set) => set.mastered).reduce((sum, set) => sum + set.members.length, 0)
      }
    };
  }

  // --- The weekly report (section 8) ---------------------------------------------------------------

  function report(level) {
    const time = now();
    const records = model(level).records;
    const share = (part, whole) => (whole ? part / whole : null);
    const settled = (set) => Boolean(set) && set.stage === "done" && (set.mastered || (set.inSrs && set.box >= 1));
    const covered = records.filter((record) => settled(setOf(record.id))).length;
    const studied = studiedIds(level);
    const retained = studied.filter((id) => setOf(id).mastered || setOf(id).box >= 3).length;
    // Calendar days `from` to `to` days back (0 = today), from the per-day totals.
    const days = state.days[level] ?? {};
    const span = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => days[dayKey(addDays(time, -(from + index)))]).filter(Boolean);
    const sum = (list, read) => list.reduce((total, day) => total + read(day), 0);
    const pair = (list, read) => {
      const answered = sum(list, (day) => read(day)[1]);
      return { answered, accuracy: share(sum(list, (day) => read(day)[0]), answered) };
    };
    const week = span(0, 6);
    // Retention: the probe items (words away for a week or more) of each of the last four weeks.
    const probes = [3, 2, 1, 0].map((back) => ({
      from: dayKey(addDays(time, -(back * 7 + 6))),
      to: dayKey(addDays(time, -back * 7)),
      ...pair(span(back * 7, back * 7 + 6), (day) => day.probe)
    }));
    // A word counts as known when its latest meaning (C1) and synonym (C2) items were both right.
    const levels = library.levels.map((name) => {
      const bank = model(name).records;
      const known = bank.filter((record) => wordOf(record.id)?.latest?.C1?.ok && wordOf(record.id)?.latest?.C2?.ok).length;
      return { level: name, words: bank.length, known, share: share(known, bank.length) ?? 0 };
    });
    const speed = pair(week, (day) => day.speed);
    const boxes = { learning: 0, relearn: 0, mastered: 0, byBox: config.srs.intervalsDays.map(() => 0) };
    for (const set of setsOf(level)) {
      if (set.stage !== "done") boxes.learning += 1;
      else if (set.mastered) boxes.mastered += 1;
      else if (set.redo?.kind === "relearn") boxes.relearn += 1;
      else boxes.byBox[set.box] += 1;
    }
    return {
      level,
      answered: sum(week, (day) => day.answered),
      coverage: { words: covered, of: records.length, share: share(covered, records.length) },
      retention: { words: retained, of: studied.length, share: share(retained, studied.length) },
      errors: Object.fromEntries(ERROR_TYPES.map((type) => [type, sum(week, (day) => day.errors[type])])),
      abilities: Object.fromEntries(ABILITIES.map((ability) => [ability, pair(week, (day) => day.abilities[ability])])),
      probes,
      levels,
      predicted: [...levels].reverse().find((entry) => entry.share >= 0.8)?.level ?? null,
      speed: { answered: speed.answered, accuracy: speed.accuracy, fast: share(sum(week, (day) => day.speed[2]), speed.answered) },
      boxes
    };
  }

  // --- The word card (L1 and the follow-ups of section 7) -------------------------------------------

  function card(id, level) {
    const record = recordFor(id, level);
    if (!record) return null;
    const home = model(record.level);
    const kinOf = (root) => (home.rootIndex.get(root.key) ?? [])
      .filter((other) => other !== record && rootSpelling(other, root))
      .sort((a, b) => Number(isStudied(b.id)) - Number(isStudied(a.id)))
      .slice(0, 2)
      .map((other) => other.en);
    return {
      id: record.id,
      en: record.en,
      pos: record.pos,
      def: record.def,
      zh: record.zh,
      pol: record.pol,
      syns: (record.plainSyns.length ? record.plainSyns : record.syns).slice(0, 3),
      mates: (home.groups.get(record.group) ?? []).filter((other) => other !== record).map((other) => ({ id: other.id, en: other.en, def: other.def })),
      confusables: record.conf.map((other) => recordFor(other, level)).filter(Boolean)
        .map((other) => ({ id: other.id, en: other.en, def: other.def, pol: other.pol, example: other.example })),
      parts: record.roots.map((key) => home.rootsByKey.get(key)).filter(Boolean).map((root) => ({
        key: root.key,
        type: root.type,
        en: root.en,
        zh: root.zh,
        spelling: rootSpelling(record, root) ?? root.forms[0],
        kin: root.type === "root" ? kinOf(root) : []
      })),
      example: record.example,
      exampleZh: record.exampleZh,
      tier: record.tier,
      level: record.level
    };
  }

  // "YYYY-MM-DD" (a real date) or nothing; returns false when the text is not a date.
  function setExamDate(text) {
    const value = typeof text === "string" ? text.trim() : "";
    if (value) {
      const [year, month, day] = value.split("-").map(Number);
      const date = new Date(year, month - 1, day);
      if (!DATE_PATTERN.test(value) || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return false;
    }
    state.examDate = value || null;
    save();
    return true;
  }

  function resetAll() {
    state = emptyState();
    save();
  }

  reload();
  return {
    get state() {
      return state;
    },
    config,
    reload,
    today,
    start,
    step: current,
    respond,
    advance,
    report,
    card,
    setExamDate,
    resetAll,
    record: recordFor,
    planSet,
    checkPools
  };
}
