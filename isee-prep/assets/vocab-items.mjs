// Vocab System, part 2: the item types of the methodology and how an answer is graded.
//
//   T1  "Which meaning fits WORD?" (kind T1def, ability C1) or "closest in meaning" (T1syn, C2)
//   T2  pick the two words that mean the same among five (C2)
//   T3  sentence completion from the word's example sentence (C4)
//   T4  connotation: positive, negative or neutral within 5 seconds (C3)
//   T5  word parts: the meaning of the word's root (T5meaning) or the word without a given root (T5odd) (C6)
//   T6  a confusable pair: put each word into its own sentence; right only if both are right (C5)
//   T7  speed round: a T1 or T4 item with 10 seconds, never counted toward a set's verdict
//   T8  write a synonym or a sentence; kept, never graded
// A builder returns null rather than an item that breaks a red line of section 5.2: one right answer only,
// wrong choices of the same part of speech, at most one look-alike, lengths within ±50% of the answer.

import { blankSentence, findForms, lower, PLAIN_WORD, sameFamily, sharesMeaning, shuffle, TOKEN, wordForms } from "./word-practice.mjs?v=202612140336";
import { contentWords, dice, jaccard, rootKeys } from "./vocab-method.mjs?v=202612140336";

export const ITEM_KINDS = ["T1def", "T1syn", "T2", "T3", "T4", "T5meaning", "T5odd", "T6", "T7", "T8"];
export const ABILITY_OF = { T1def: "C1", T1syn: "C2", T2: "C2", T3: "C4", T4: "C3", T5meaning: "C6", T5odd: "C6", T6: "C5" };
export const DIFFICULTIES = ["easy", "mid", "hard"];
export const POLARITY_CHOICES = ["+", "-", "0"];
// Errors that say nothing about knowing the word (section 7): a sentence-logic slip, a timeout.
export const NON_KNOWLEDGE_ERRORS = ["E6", "E7"];

const SHIFT = { T1: 0, T2: 1, T3: 1, T4: -1, T5: 0, T6: 1, T7: -1, T8: 0 };
const OPPOSITE = { "+": "-", "-": "+" };

// Tier 1 words in quick formats are easy; tier 3 words in sentence or pair formats are hard.
export function difficultyOf(type, tier) {
  const score = tier - 1 + SHIFT[type];
  return score <= 0 ? "easy" : score === 1 ? "mid" : "hard";
}

const pick = (items, rng) => items[Math.floor(rng() * items.length)];
const within = (length, reference, [low, high]) => length >= reference * low && length <= reference * high;

// The costly checks run only on the few candidates actually considered, once each.
function memo(test) {
  const cache = new Map();
  return (value) => {
    if (!cache.has(value)) cache.set(value, test(value));
    return cache.get(value);
  };
}

// True when `text` shows the word in any form a reader would recognise, inflected or derived ("concisely").
export function mentions(text, word) {
  const own = lower(word);
  const forms = wordForms(own);
  for (const match of String(text ?? "").matchAll(TOKEN)) {
    const token = lower(match[0]).replace(/'s$/, "");
    if (forms.has(token) || (token.length >= 4 && sameFamily(token, own))) return true;
    if (own.length >= 3 && token.startsWith(own) && token.length - own.length <= 4) return true;
  }
  return false;
}

// The example sentence with the word blanked, or null when what is left still gives the word away.
export function blankExample(record) {
  const hits = findForms(record.example, record.id);
  if (!hits.length) return null;
  const stem = blankSentence(record.example, hits);
  if (mentions(stem, record.id)) return null;
  return { stem, surface: hits[0].text };
}

// --- Relations that would make a wrong choice right ---------------------------------------------

function wordsRelated(model, a, b) {
  const x = lower(a);
  const y = lower(b);
  return x === y || model.bank.equivalent(x).has(y) || model.bank.equivalent(y).has(x) || sameFamily(x, y);
}

export function recordsRelated(model, a, b) {
  return a === b || a.group === b.group || wordsRelated(model, a.id, b.id)
    || a.syns.includes(b.id) || b.syns.includes(a.id) || a.syns.some((word) => b.syns.includes(word))
    || sharesMeaning(a.term, b.term);
}

// A pool word clashes with the target when it could mean the same as the target or as a right answer.
function entryClashes(model, target, entry, answers) {
  if (wordsRelated(model, entry.text, target.id) || answers.some((word) => wordsRelated(model, word, entry.text))) return true;
  return entry.owners.some((owner) => owner === target || owner.group === target.group || answers.includes(owner.id)
    || answers.some((word) => owner.syns.includes(word)) || sharesMeaning(target.term, owner.term));
}

function entriesRelated(model, a, b) {
  return wordsRelated(model, a.text, b.text) || a.owners.some((owner) => b.owners.some((other) => other === owner || other.group === owner.group));
}

// At most one wrong choice may look like the word or the answer (Dice ≥ 0.5: "eminent" / "imminent").
function lookAlikeOk(model, text, references, chosenTexts) {
  const looksLike = (word) => references.some((reference) => dice(word, reference) >= model.config.items.lookAlikeDice);
  return !looksLike(text) || !chosenTexts.some(looksLike);
}

// --- Choosing wrong answers by connotation ---------------------------------------------------

// Wrong choices for a positive or negative answer: one of the opposite connotation (a second one in one item
// of five, so 40% of wrong choices on average) and at least one of the same connotation, which keeps most items
// from being solvable by connotation alone. A neutral answer gets at least one neutral wrong choice.
function slotsFor(pol, count, rng) {
  if (OPPOSITE[pol]) {
    const opposite = Math.min(count - 1, rng() < 0.2 ? 2 : 1);
    return [...Array(opposite).fill("opposite"), "same", ...Array(count - opposite - 1).fill("other")];
  }
  return ["same", ...Array(count - 1).fill("other")];
}

function fitsSlot(slot, pol, answerPol) {
  if (slot === "opposite") return pol === OPPOSITE[answerPol];
  if (slot === "same") return pol === answerPol;
  return pol !== OPPOSITE[answerPol];
}

function pickDistractors(candidates, count, answerPol, rng, fits) {
  const chosen = [];
  for (const slot of slotsFor(answerPol, count, rng)) {
    const free = (candidate, wanted) => !chosen.includes(candidate) && fitsSlot(wanted, candidate.pol, answerPol) && fits(candidate, chosen);
    const found = candidates.find((candidate) => free(candidate, slot)) ?? candidates.find((candidate) => free(candidate, "other"));
    if (!found) return null;
    chosen.push(found);
  }
  return chosen;
}

// Solvable by connotation alone: every wrong choice has a known connotation that differs from the answer's.
export function isEliminable(answerPol, wrongPols) {
  return POLARITY_CHOICES.includes(answerPol) && wrongPols.every((pol) => POLARITY_CHOICES.includes(pol) && pol !== answerPol);
}

// --- Item builders --------------------------------------------------------------------------

function item(target, kind, fields) {
  const type = kind.slice(0, 2);
  return {
    id: `${kind}:${target.id}`,
    kind,
    type,
    ability: ABILITY_OF[kind] ?? null,
    word: target.id,
    words: [target.id],
    level: target.level,
    difficulty: difficultyOf(type, target.tier),
    timeLimitMs: null,
    counted: true,
    eliminable: false,
    ...fields
  };
}

function assemble(ctx, target, kind, fields, correct, wrong) {
  const choices = shuffle([correct, ...wrong], ctx.rng);
  return item(target, kind, { ...fields, choices, answer: choices.indexOf(correct), eliminable: isEliminable(correct.pol, wrong.map((choice) => choice.pol)) });
}

// Words that can stand as the synonym answer: one-word synonyms and the other members of the synonym group.
function synonymAnswers(model, target) {
  const mates = (model.groups.get(target.group) ?? []).filter((other) => other !== target).map((other) => other.id);
  return [...new Set([...target.plainSyns, ...mates])].filter((word) => PLAIN_WORD.test(word) && !sameFamily(word, target.id));
}

function definitionItem(ctx, target) {
  const { model, rng } = ctx;
  const settings = model.config.items;
  if (mentions(target.def, target.id)) return null;
  const answerWords = contentWords(target.def);
  const clean = memo((other) => !recordsRelated(model, target, other) && !mentions(other.def, target.id)
    && jaccard(contentWords(other.def), answerWords) < settings.defOverlapMax);
  const candidates = shuffle(model.byPos.get(target.pos) ?? [], rng).filter((other) => within(other.def.length, target.def.length, settings.lengthRatio));
  const wrong = pickDistractors(candidates, settings.choices - 1, target.pol, rng, (candidate, chosen) => clean(candidate)
    && lookAlikeOk(model, candidate.id, [target.id], chosen.map((other) => other.id))
    && chosen.every((other) => !recordsRelated(model, other, candidate) && jaccard(contentWords(other.def), contentWords(candidate.def)) < settings.defOverlapMax));
  if (!wrong) return null;
  return assemble(ctx, target, "T1def", { stem: target.en }, { text: target.def, word: target.id, pol: target.pol },
    wrong.map((other) => ({ text: other.def, word: other.id, pol: other.pol })));
}

function synonymItem(ctx, target) {
  const { model, rng } = ctx;
  const settings = model.config.items;
  const answers = synonymAnswers(model, target);
  if (!answers.length) return null;
  const answer = pick(answers, rng);
  const clean = memo((entry) => !entryClashes(model, target, entry, [answer]));
  const candidates = shuffle(model.pool.get(target.pos) ?? [], rng).filter((entry) => within(entry.text.length, answer.length, settings.lengthRatio));
  const wrong = pickDistractors(candidates, settings.choices - 1, target.pol, rng, (candidate, chosen) => clean(candidate)
    && lookAlikeOk(model, candidate.text, [target.id, answer], chosen.map((other) => other.text))
    && chosen.every((other) => !entriesRelated(model, other, candidate)));
  if (!wrong) return null;
  return assemble(ctx, target, "T1syn", { stem: target.en }, { text: answer, word: model.byId.has(answer) ? answer : null, pol: target.pol },
    wrong.map((entry) => ({ text: entry.text, word: entry.record?.id ?? null, pol: entry.pol })));
}

function pickTwoItem(ctx, target) {
  const { model, rng } = ctx;
  const settings = model.config.items;
  const answers = synonymAnswers(model, target);
  if (!answers.length) return null;
  const partner = pick(answers, rng);
  const reference = (target.id.length + partner.length) / 2;
  const clean = memo((entry) => !entryClashes(model, target, entry, [partner]));
  const candidates = shuffle(model.pool.get(target.pos) ?? [], rng).filter((entry) => within(entry.text.length, reference, settings.lengthRatio));
  const wrong = pickDistractors(candidates, settings.pickTwoChoices - 2, target.pol, rng, (candidate, chosen) => clean(candidate)
    && lookAlikeOk(model, candidate.text, [target.id, partner], chosen.map((other) => other.text))
    && chosen.every((other) => !entriesRelated(model, other, candidate)));
  if (!wrong) return null;
  const right = [{ text: target.en, word: target.id, pol: target.pol }, { text: partner, word: model.byId.has(partner) ? partner : null, pol: target.pol }];
  const choices = shuffle([...right, ...wrong.map((entry) => ({ text: entry.text, word: entry.record?.id ?? null, pol: entry.pol }))], rng);
  return item(target, "T2", {
    stem: null,
    choices,
    answers: right.map((choice) => choices.indexOf(choice)).sort((a, b) => a - b),
    eliminable: isEliminable(target.pol, wrong.map((entry) => entry.pol))
  });
}

function sentenceItem(ctx, target) {
  const { model, rng } = ctx;
  const settings = model.config.items;
  const blank = blankExample(target);
  if (!blank) return null;
  const tokens = new Set([...blank.stem.matchAll(TOKEN)].map((match) => lower(match[0])));
  const clean = memo((other) => !recordsRelated(model, target, other) && ![...wordForms(other.id)].some((form) => tokens.has(form)));
  const candidates = shuffle(model.byPos.get(target.pos) ?? [], rng).filter((other) => within(other.en.length, target.en.length, settings.lengthRatio));
  const wrong = pickDistractors(candidates, settings.choices - 1, target.pol, rng, (candidate, chosen) => clean(candidate)
    && lookAlikeOk(model, candidate.id, [target.id], chosen.map((other) => other.id))
    && chosen.every((other) => !recordsRelated(model, other, candidate)));
  if (!wrong) return null;
  return assemble(ctx, target, "T3", { stem: blank.stem, surface: blank.surface }, { text: target.en, word: target.id, pol: target.pol },
    wrong.map((other) => ({ text: other.en, word: other.id, pol: other.pol })));
}

function polarityItem(ctx, target) {
  const choices = POLARITY_CHOICES.map((pol) => ({ text: pol, pol }));
  return item(target, "T4", { stem: target.en, choices, answer: POLARITY_CHOICES.indexOf(target.pol), timeLimitMs: ctx.model.config.items.polarityMs });
}

// The spelling of the root inside the word ("ceiv" in "perceive"), or null when the word does not show it.
export function rootSpelling(record, root) {
  return [...root.forms].sort((a, b) => b.length - a.length).find((form) => record.id.includes(form)) ?? null;
}

// Two root meanings overlap when they share a word or a word stem ("lively, awake" / "life, live").
function meaningsOverlap(a, b) {
  const left = [...contentWords(a)];
  return [...contentWords(b)].some((word) => left.some((other) => other === word || sameFamily(other, word)));
}

function rootMeaningItem(ctx, target, key) {
  const { model, rng } = ctx;
  const root = model.rootsByKey.get(key);
  const spelling = rootSpelling(target, root);
  if (!spelling || mentions(root.en, target.id)) return null;
  const used = new Set(target.roots);
  const candidates = shuffle([...model.rootsByKey.values()], rng).filter((other) => other.type === "root" && !used.has(other.key)
    && !meaningsOverlap(other.en, root.en) && !mentions(other.en, target.id) && within(other.en.length, root.en.length, model.config.items.lengthRatio));
  const wrong = [];
  for (const other of candidates) {
    if (wrong.length === model.config.items.choices - 1) break;
    if (wrong.every((chosen) => !meaningsOverlap(chosen.en, other.en))) wrong.push(other);
  }
  if (wrong.length < model.config.items.choices - 1) return null;
  const toChoice = (part) => ({ text: part.en, zh: part.zh, root: part.key, pol: "?" });
  return assemble(ctx, target, "T5meaning", { stem: target.en, root: key, spelling }, toChoice(root), wrong.map(toChoice));
}

function rootOddItem(ctx, target, key) {
  const { model, rng } = ctx;
  const root = model.rootsByKey.get(key);
  if (!rootSpelling(target, root)) return null;
  const family = shuffle((model.rootIndex.get(key) ?? []).filter((other) => other !== target && !sameFamily(other.id, target.id) && rootSpelling(other, root)), rng);
  const kin = [];
  for (const other of family) {
    if (kin.length === 2) break;
    if (kin.every((chosen) => !sameFamily(chosen.id, other.id))) kin.push(other);
  }
  if (kin.length < 2) return null;
  const rooted = [target, ...kin];
  const reference = rooted.reduce((sum, record) => sum + record.id.length, 0) / rooted.length;
  const odd = shuffle(model.records, rng).find((other) => !other.roots.includes(key)
    && !root.forms.some((form) => other.id.includes(form))
    && rooted.every((record) => !sameFamily(record.id, other.id))
    && within(other.id.length, reference, model.config.items.lengthRatio));
  if (!odd) return null;
  const toChoice = (record) => ({ text: record.en, word: record.id, pol: "?", spelling: rootSpelling(record, root) });
  return assemble(ctx, target, "T5odd", { stem: null, root: key, spelling: rootSpelling(target, root) }, toChoice(odd), rooted.map(toChoice));
}

// T5 for a word with a real root: "which word does not contain the root" when the level has two more words
// with that root, otherwise "what does the root mean". Word without a usable root: null.
function rootItem(ctx, target, variant) {
  for (const key of shuffle(rootKeys(target, ctx.model.rootsByKey), ctx.rng)) {
    const built = (variant !== "T5meaning" && rootOddItem(ctx, target, key)) || (variant !== "T5odd" && rootMeaningItem(ctx, target, key));
    if (built) return built;
  }
  return null;
}

// T6 for a confusable pair: each word's example sentence with the word blanked, or (when an example would
// give a word away) the two definitions. The student assigns each word to one stem.
export function confusableItem(ctx, a, b) {
  const [first, second] = [a, b].sort((x, y) => x.id.localeCompare(y.id));
  const blanks = [blankExample(first), blankExample(second)];
  let variant = "sentence";
  let stems;
  if (blanks.every(Boolean) && !mentions(blanks[0].stem, second.id) && !mentions(blanks[1].stem, first.id)) {
    stems = blanks.map((blank) => blank.stem);
  } else {
    variant = "definition";
    stems = [first.def, second.def];
    if ([first, second].some((record) => stems.some((stem) => mentions(stem, record.id)))) return null;
  }
  const order = shuffle([0, 1], ctx.rng);
  return {
    ...item(first, "T6", {}),
    id: `T6:${first.id}|${second.id}`,
    words: [first.id, second.id],
    difficulty: difficultyOf("T6", Math.max(first.tier, second.tier)),
    variant,
    stem: null,
    choices: [{ text: first.en, word: first.id, pol: first.pol }, { text: second.en, word: second.id, pol: second.pol }],
    sentences: order.map((index) => stems[index]),
    answers: order
  };
}

function speedItem(ctx, target) {
  for (const kind of shuffle(["T1def", "T1syn", "T4"], ctx.rng)) {
    const base = BUILDERS[kind](ctx, target);
    if (base) {
      return { ...base, id: `T7:${target.id}`, kind: "T7", type: "T7", base: kind, ability: null, baseAbility: ABILITY_OF[kind],
        difficulty: difficultyOf("T7", target.tier), timeLimitMs: ctx.model.config.items.speedMs, counted: false };
    }
  }
  return null;
}

function writeItem(ctx, target) {
  return item(target, "T8", { stem: target.en, prompt: ctx.rng() < 0.5 ? "synonym" : "sentence", choices: [], counted: false });
}

const BUILDERS = {
  T1def: definitionItem,
  T1syn: synonymItem,
  T2: pickTwoItem,
  T3: sentenceItem,
  T4: polarityItem,
  T5meaning: (ctx, target) => rootItem(ctx, target, "T5meaning"),
  T5odd: (ctx, target) => rootItem(ctx, target, "T5odd"),
  T5: (ctx, target) => rootItem(ctx, target, null),
  T7: speedItem,
  T8: writeItem
};

// One item of `kind` about `record`; T6 also needs the other word of the pair. `ctx` = { model, rng }.
export function buildItem(ctx, record, kind, partner = null) {
  if (kind === "T6") return partner ? confusableItem(ctx, record, partner) : null;
  return BUILDERS[kind]?.(ctx, record) ?? null;
}

// --- Grading -------------------------------------------------------------------------------

export function isCorrect(question, choice) {
  if (question.type === "T2") return Array.isArray(choice) && choice.length === 2 && [...choice].sort((a, b) => a - b).every((value, index) => value === question.answers[index]);
  if (question.type === "T6") return Array.isArray(choice) && choice.length === 2 && choice.every((value, index) => value === question.answers[index]);
  return choice === question.answer;
}

// Section 7. `response` = { choice, latencyMs, timedOut }; `knowsMeaning(word)` says whether the student's
// latest definition item on the word was right (a missed sentence is then E6, sentence logic, not E1).
// Returns { correct, error, reversal, latencyMs, fast }; a T8 answer is never graded (correct: null).
export function gradeItem(question, response = {}, { knowsMeaning = () => false, fastMs = 3000 } = {}) {
  const latencyMs = Number.isFinite(response.latencyMs) ? response.latencyMs : null;
  const result = { correct: false, error: null, reversal: false, latencyMs, fast: latencyMs !== null && latencyMs < fastMs };
  if (question.type === "T8") return { ...result, correct: null };
  const late = response.timedOut || (question.timeLimitMs && latencyMs !== null && latencyMs > question.timeLimitMs);
  if (late) return { ...result, error: "E7" };
  const { choice } = response;
  if (isCorrect(question, choice)) return { ...result, correct: true };
  const kind = question.base ?? question.kind;
  if (kind === "T4") {
    const picked = question.choices[choice]?.pol;
    const answer = question.choices[question.answer].pol;
    return { ...result, error: "E2", reversal: Boolean(OPPOSITE[answer]) && picked === OPPOSITE[answer] };
  }
  const answerPol = question.type === "T2" ? question.choices[question.answers[0]].pol : question.choices[question.answer]?.pol;
  const picked = (Array.isArray(choice) ? (question.type === "T6" ? [] : choice) : [choice]).map((index) => question.choices[index]).filter(Boolean);
  if (OPPOSITE[answerPol] && picked.some((option) => option.pol === OPPOSITE[answerPol])) return { ...result, error: "E2", reversal: true };
  const error = { T2: "E3", T6: "E4", T5meaning: "E5", T5odd: "E5" }[kind]
    ?? (kind === "T3" ? (knowsMeaning(question.word) ? "E6" : "E1") : "E1");
  return { ...result, error };
}

// --- Putting items in order (section 5.4) --------------------------------------------------------

// The order of difficulties: each level spread evenly through the quiz, so it never runs easy to hard.
export function difficultyPattern(difficulties) {
  const groups = new Map(DIFFICULTIES.map((level) => [level, difficulties.filter((value) => value === level).length]));
  const slots = [];
  for (const [level, count] of groups) for (let index = 0; index < count; index += 1) slots.push({ level, at: (index + 0.5) / count, rank: ["mid", "hard", "easy"].indexOf(level) });
  return slots.sort((a, b) => a.at - b.at || a.rank - b.rank).map((slot) => slot.level);
}

function itemFacts(question, lookup, rootsByKey) {
  const records = question.words.map(lookup).filter(Boolean);
  return { question, groups: new Set(records.map((record) => record.group)), roots: new Set(records.flatMap((record) => rootKeys(record, rootsByKey))) };
}

// Orders a quiz: items about one synonym group never next to each other, items about one root at least
// `rootGap` places apart, difficulties interleaved. Rules are relaxed only when nothing else is left.
export function orderItems(items, { lookup, rootsByKey, rootGap = 3 }) {
  const facts = items.map((question) => itemFacts(question, lookup, rootsByKey));
  const pattern = difficultyPattern(items.map((question) => question.difficulty));
  const placed = [];
  const remaining = [...facts];
  const groupLeft = (entry) => remaining.filter((other) => [...other.groups].some((group) => entry.groups.has(group))).length;
  const fits = (entry, gap) => {
    const last = placed[placed.length - 1];
    if (last && [...entry.groups].some((group) => last.groups.has(group))) return false;
    for (let back = 1; back < gap && back <= placed.length; back += 1) {
      if ([...entry.roots].some((key) => placed[placed.length - back].roots.has(key))) return false;
    }
    return true;
  };
  while (remaining.length) {
    const want = pattern[placed.length];
    let best = null;
    let bestScore = -Infinity;
    for (const gap of [rootGap, 2, 0]) {
      for (const entry of remaining) {
        if (gap && !fits(entry, gap)) continue;
        const left = groupLeft(entry);
        // A group that holds most of what is left must go first, or its items end up side by side.
        const score = (left * 2 > remaining.length ? 100 : 0) + (entry.question.difficulty === want ? 10 : 0) + left;
        if (score > bestScore) {
          best = entry;
          bestScore = score;
        }
      }
      if (best) break;
    }
    remaining.splice(remaining.indexOf(best), 1);
    placed.push(best);
  }
  return placed.map((entry) => entry.question);
}

// The red lines of sections 5.2 and 5.4 checked over a finished quiz (the tests use this; so can a reviewer).
export function auditQuiz(items, { lookup, rootsByKey, bank, config }) {
  const facts = items.map((question) => itemFacts(question, lookup, rootsByKey));
  const report = { doubleKeys: 0, repeatedAnswers: 0, eliminableShare: 0, maxPerGroup: 0, adjacentGroups: 0, consecutiveRoots: 0, lengthViolations: 0, lookAlikeViolations: 0, mixedPos: 0 };
  const answersSeen = new Set();
  const perGroup = new Map();
  const [low, high] = config.items.lengthRatio;
  for (const [index, entry] of facts.entries()) {
    const { question } = entry;
    for (const group of entry.groups) perGroup.set(group, (perGroup.get(group) ?? 0) + 1);
    const previous = facts[index - 1];
    if (previous && [...entry.groups].some((group) => previous.groups.has(group))) report.adjacentGroups += 1;
    if (previous && [...entry.roots].some((key) => previous.roots.has(key))) report.consecutiveRoots += 1;
    if (question.eliminable) report.eliminableShare += 1;
    if (!["T1def", "T1syn", "T2", "T3"].includes(question.base ?? question.kind)) continue;
    const keys = question.type === "T2" ? question.answers : [question.answer];
    const right = keys.map((key) => question.choices[key]);
    const wrong = question.choices.filter((_, key) => !keys.includes(key));
    for (const choice of right) {
      const text = lower(choice.text);
      if (answersSeen.has(text)) report.repeatedAnswers += 1;
      answersSeen.add(text);
    }
    if (question.kind !== "T1def" && question.base !== "T1def") {
      if (wrong.some((choice) => right.some((answer) => bank.equivalent(lower(answer.text)).has(lower(choice.text))))) report.doubleKeys += 1;
      const target = lookup(question.word);
      if (wrong.filter((choice) => dice(choice.text, target.id) >= config.items.lookAlikeDice).length > 1) report.lookAlikeViolations += 1;
      const posOf = (choice) => (choice.word ? lookup(choice.word)?.pos : null);
      if (wrong.some((choice) => posOf(choice) && posOf(choice) !== target.pos)) report.mixedPos += 1;
    }
    const reference = right.reduce((sum, choice) => sum + choice.text.length, 0) / right.length;
    if (wrong.some((choice) => choice.text.length < reference * low || choice.text.length > reference * high)) report.lengthViolations += 1;
  }
  report.maxPerGroup = Math.max(0, ...perGroup.values());
  report.eliminableShare = items.length ? report.eliminableShare / items.length : 0;
  return report;
}
