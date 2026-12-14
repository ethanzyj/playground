// The Vocab System (the vocabulary methodology): sets, items, the daily check and the review schedule,
// including the six acceptance cases of section 10 of the methodology.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GLOSSARY, TOPICS, PROBLEMS, allConcepts } from "../assets/data.mjs";
import { createLevelScopes } from "../assets/level-scope.mjs";
import { VOCAB_NOTES } from "../assets/content/vocab-notes.mjs";
import { ZIPF } from "../assets/content/vocab-frequency.mjs";
import { ROOTS_BY_KEY } from "../assets/content/word-roots.mjs";
import { VOCAB_CONFIG, DAY_MS, addDays, createVocabLibrary, dayKey, dayNumber, rootsWithin } from "../assets/vocab-method.mjs";
import { auditQuiz, blankExample, buildItem, mentions } from "../assets/vocab-items.mjs";
import { seededRng } from "../assets/word-practice.mjs";
import {
  STATE_VERSION,
  applyVerdict,
  createVocabSystem,
  dailyCheckSize,
  emptyWord,
  errorRate,
  hardPending,
  judgeSet,
  meetsThreshold,
  normalizeState,
  probeWeight,
  recentlyMissed,
  recordAttempt,
  wordPriority
} from "../assets/vocab-schedule.mjs";

const scopeFor = createLevelScopes({ topics: TOPICS, concepts: allConcepts(), problems: PROBLEMS, glossary: GLOSSARY });
const library = createVocabLibrary({
  glossary: GLOSSARY,
  termsForLevel: (level) => scopeFor(level).glossary.filter((term) => term.kind === "vocab"),
  notes: VOCAB_NOTES,
  zipf: ZIPF,
  rootsByKey: ROOTS_BY_KEY,
  levels: ["lower", "middle", "upper"]
});
const HOUR = 3600000;
// Day `day` of the test calendar (5 January 2026 is day 0), at `hour` local time.
const at = (day, hour = 9) => new Date(2026, 0, 5 + day, hour).getTime();
const OPPOSITE = { "+": "-", "-": "+" };

function makeSystem({ start = at(0), seed = 7, config } = {}) {
  const memory = new Map();
  const store = {
    read: (key, fallback) => (memory.has(key) ? JSON.parse(memory.get(key)) : fallback),
    write: (key, value) => memory.set(key, JSON.stringify(value))
  };
  const clock = { t: start };
  const vs = createVocabSystem({ library, store, now: () => clock.t, seed, ...(config ? { config } : {}) });
  return { vs, clock, memory, store };
}

const rightChoice = (item) => (item.type === "T2" || item.type === "T6" ? item.answers : item.answer);

// A wrong answer; unless `reversal`, one that does not take a positive word for a negative one (or back).
function wrongChoice(item, { reversal = false } = {}) {
  if (item.type === "T6") return [item.answers[1], item.answers[0]];
  const keys = item.type === "T2" ? item.answers : [item.answer];
  const opposite = OPPOSITE[item.choices[keys[0]].pol];
  const wrong = item.choices.map((_, index) => index).filter((index) => !keys.includes(index));
  const safe = wrong.filter((index) => !opposite || item.choices[index].pol !== opposite);
  const pool = !reversal && safe.length >= keys.length ? safe : wrong;
  return item.type === "T2" ? pool.slice(0, 2) : pool[0];
}

// Answers a whole session: `knows(step, session)` says whether this answer (or self-test) is right.
function play(vs, clock, session, knows = () => true, options = {}) {
  assert.ok(session, "the session started");
  let step = vs.step(session);
  let guard = 0;
  while (step && guard++ < 3000) {
    let response = {};
    if (step.type === "known") response = { known: false };
    else if (step.type === "recall") response = { recalled: knows(step, session) };
    else if (step.type === "item" && step.item.type === "T8") response = { text: "A sentence of my own." };
    else if (step.type === "item") response = { choice: knows(step, session) ? rightChoice(step.item) : wrongChoice(step.item, options), latencyMs: 2000 };
    vs.respond(session, response);
    clock.t += 4000;
    step = vs.advance(session);
  }
  assert.ok(session.done, "the session ran to its end");
  return session;
}

const learnSet = (vs, clock, level = "middle", knows = () => true) => play(vs, clock, vs.start(level, "learn"), knows);
const itemsOf = (session) => session.queue.filter((step) => step.type === "item").map((step) => step.item);

// --- Rules -----------------------------------------------------------------------------------

test("the priority of a word follows the formula of section 6.3", () => {
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
  // Never tried (0.3), not overdue, tier 2 (0.7), no exam date (0.5).
  close(wordPriority({}), 0.35 * 0.3 + 0.2 * 0.7 + 0.15 * 0.5);
  // Always wrong, far overdue (capped at twice the interval), tier 1, exam in 10 days.
  close(wordPriority({ errorRate: 1, overdueDays: 30, intervalDays: 3, tier: 1, examDays: 10 }), 0.35 + 0.3 * 2 + 0.2 + 0.15);
  close(wordPriority({ errorRate: 0, overdueDays: 1, intervalDays: 2, tier: 3, examDays: 45 }), 0.3 * 0.5 + 0.2 * 0.4 + 0.15 * 0.5);
  assert.equal(errorRate([]), 0.3, "a word never tried counts as 0.3");
  assert.equal(errorRate([{ ok: false, error: "E1" }, { ok: true }, { ok: true }, { ok: true }]), 0, "only the last three answers count");
  assert.equal(errorRate([{ ok: false, error: "E1" }, { ok: false, error: "E7" }, { ok: false, error: "E6" }, { ok: true }]), 0.5, "timeouts and logic slips are not knowledge errors");
});

test("the daily check is 1.75 times the day's new words, at most 60, else the mean of the last three days", () => {
  const time = at(3, 15);
  const days = (entries) => Object.fromEntries(entries.map(([back, day]) => [dayKey(addDays(time, -back)), day]));
  assert.equal(dailyCheckSize(days([[0, { newWords: 25 }]]), time), 44);
  assert.equal(dailyCheckSize(days([[0, { newWords: 40 }]]), time), 60);
  assert.equal(dailyCheckSize(days([[1, { checkSize: 30 }], [2, { checkSize: 24 }], [3, { checkSize: 12 }]]), time), 22);
  assert.equal(dailyCheckSize({}, time), 15, "never below 15");
});

test("a probe word weighs nothing before day 7 away, then more each day (section 5.3)", () => {
  assert.equal(probeWeight(6), 0);
  assert.equal(probeWeight(7), 1);
  assert.ok(probeWeight(8) > probeWeight(7));
});

test("one miss is allowed when an ability was tested on fewer than ten items", () => {
  assert.equal(meetsThreshold([7, 8], 0.9), true);
  assert.equal(meetsThreshold([6, 8], 0.9), false);
  assert.equal(meetsThreshold([9, 10], 0.9), true);
  assert.equal(meetsThreshold([8, 10], 0.9), false);
  assert.equal(meetsThreshold([0, 0], 0.9), true, "an ability no item tested does not block");
});

test("a set passes only with every gate ability met and no polarity reversal (section 5.5)", () => {
  const results = (spec) => spec.flatMap(([ability, right, wrong, error = "E1"]) => [
    ...Array.from({ length: right }, () => ({ ability, correct: true, error: null, reversal: false, counted: true })),
    ...Array.from({ length: wrong }, () => ({ ability, correct: false, error, reversal: error === "E2", counted: true }))
  ]);
  assert.equal(judgeSet(results([["C1", 10, 0], ["C2", 10, 0], ["C4", 10, 0]])).verdict, "pass");
  assert.equal(judgeSet(results([["C1", 10, 1], ["C2", 10, 0], ["C4", 10, 0]])).verdict, "pass-errors");
  assert.equal(judgeSet(results([["C1", 10, 0], ["C2", 10, 0], ["C4", 10, 1, "E2"]])).verdict, "fail", "a reversal is fatal");
  assert.equal(judgeSet(results([["C1", 10, 0], ["C2", 6, 4], ["C4", 10, 0]])).verdict, "fail");
  const ignored = results([["C1", 10, 0], ["C2", 10, 0]]).concat({ ability: "C4", correct: false, error: "E1", reversal: false, counted: false });
  assert.equal(judgeSet(ignored).verdict, "pass", "items that do not count (speed rounds, drills) never decide");
});

// --- Section 10, acceptance case 1 ---------------------------------------------------------------

test("10.1 a new set keeps synonym groups and confusable pairs whole, at most two words per root, tiers within one", () => {
  for (const level of ["upper", "middle", "lower"]) {
    const { vs, clock } = makeSystem();
    const plan = vs.planSet(level, clock.t);
    const model = library.model(level);
    const members = new Set(plan.members);
    const own = plan.records.filter((record) => !plan.levels[record.id]);
    assert.equal(plan.tier, 1, `${level}: the first set is a tier 1 set`);
    assert.ok(plan.members.length >= VOCAB_CONFIG.set.min && plan.members.length <= VOCAB_CONFIG.set.max, `${level}: ${plan.members.length} words`);
    assert.equal(members.size, plan.members.length, `${level}: no word twice`);
    for (const record of own) {
      for (const mate of model.groups.get(record.group) ?? []) assert.ok(members.has(mate.id), `${level}: ${record.id} without its synonym ${mate.id}`);
      for (const partner of record.conf.filter((id) => model.byId.has(id))) assert.ok(members.has(partner), `${level}: ${record.id} without ${partner}`);
    }
    assert.ok(rootsWithin(plan.records, model.rootsByKey, VOCAB_CONFIG.set.maxSameRoot), `${level}: a root more than twice`);
    const tiers = own.map((record) => record.tier);
    assert.ok(Math.max(...tiers) - Math.min(...tiers) <= VOCAB_CONFIG.set.maxTierGap, `${level}: tiers ${tiers}`);
  }
});

test("a set still fills up when a review word shares a root with its first unit; that word gives way unless it is hard", () => {
  const level = "middle";
  const model = library.model(level);
  const wordOfStep = (step) => step.word ?? step.item?.word;
  // "provide" (pro + vid) is in the first set, and the next one starts with the confusable pair review / preview (vid).
  // Missing its second item leaves it a recently missed word; missing every item makes it a hard word.
  for (const hard of [false, true]) {
    const { vs, clock } = makeSystem();
    let seen = 0;
    learnSet(vs, clock, level, (step) => !(step.type === "item" && wordOfStep(step) === "provide" && (hard || (seen += 1) === 2)));
    // A hard word joins a new set on the days of its spaced repeats; today's ran in the round itself.
    if (hard) clock.t = at(1);
    const provide = vs.state.words.provide;
    assert.ok(hard ? hardPending(provide, clock.t) : recentlyMissed(provide.attempts) && !provide.hard, "provide is a guest candidate");
    const plan = vs.planSet(level, clock.t);
    assert.ok(["review", "preview"].every((id) => plan.members.includes(id)), `the next set starts with ${plan.members.slice(0, 2)}`);
    assert.equal(plan.guests.includes("provide"), hard, hard ? "a hard word always joins" : "a missed word that would be a third vid word gives way");
    assert.ok(plan.members.length + plan.guests.length >= VOCAB_CONFIG.set.min, `${plan.members.length} new words and ${plan.guests.length} guests`);
    const others = plan.guests.filter((id) => !hardPending(vs.state.words[id], clock.t)).map((id) => model.byId.get(id));
    assert.ok(rootsWithin([...plan.records, ...others], model.rootsByKey, VOCAB_CONFIG.set.maxSameRoot), "no root a third time but for a hard word");
  }
});

// --- Section 10, acceptance case 2 ---------------------------------------------------------------

test("10.2 a daily check of 20+ items keeps the red lines of sections 5.2 and 5.4", () => {
  const level = "middle";
  const model = library.model(level);
  const config = { ...VOCAB_CONFIG, quiz: { ...VOCAB_CONFIG.quiz, minDaily: 30 } };
  for (const seed of [1, 2, 3]) {
    const { vs, clock } = makeSystem({ seed, config });
    learnSet(vs, clock, level);
    learnSet(vs, clock, level);
    clock.t = at(2);
    const session = vs.start(level, "check");
    const items = itemsOf(session);
    assert.ok(items.length >= 20, `seed ${seed}: only ${items.length} items`);
    const audit = auditQuiz(items, { lookup: (id) => vs.record(id, level), rootsByKey: model.rootsByKey, bank: model.bank, config });
    assert.deepEqual(
      { ...audit, eliminableShare: audit.eliminableShare <= config.quiz.eliminableMax, maxPerGroup: audit.maxPerGroup <= config.quiz.maxPerGroup },
      { doubleKeys: 0, repeatedAnswers: 0, eliminableShare: true, maxPerGroup: true, adjacentGroups: 0, consecutiveRoots: 0, lengthViolations: 0, lookAlikeViolations: 0, mixedPos: 0 },
      `seed ${seed}`
    );
    const perWord = new Map();
    for (const item of items) for (const id of item.words) perWord.set(id, (perWord.get(id) ?? 0) + 1);
    assert.ok(Math.max(...perWord.values()) <= config.quiz.maxItemsPerWord, `seed ${seed}: a word asked more than twice`);
  }
});

// --- Section 10, acceptance case 6 ---------------------------------------------------------------

test("10.6 a blanked sentence that still shows a form of the word is blocked: no sentence item is made", () => {
  const leaky = "Most drivers comply with the rules, and their compliance keeps the roads safe.";
  assert.equal(blankExample({ id: "comply", example: leaky }), null);
  const model = library.model("middle");
  const record = model.byId.get("comply");
  assert.ok(record, "comply is a Middle word");
  const ctx = { model, rng: seededRng(3) };
  assert.ok(buildItem(ctx, record, "T3"), "its own example builds a sentence item");
  assert.equal(buildItem(ctx, { ...record, example: leaky }, "T3"), null);
  for (const other of model.records) {
    const item = buildItem({ model, rng: seededRng(5) }, other, "T3");
    if (item) assert.ok(!mentions(item.stem, other.id), `${other.id}: "${item.stem}"`);
  }
});

// --- Section 10, acceptance cases 3, 4 and 5 ---------------------------------------------------------

// A Middle set learnt on day 0 and passed at every review up to box 4: day 0 afternoon, then days 1, 4 and 11.
function setInBox4() {
  const system = makeSystem();
  const { vs, clock } = system;
  const { setId } = learnSet(vs, clock);
  const boxes = [];
  for (const time of [at(0, 14), at(1), at(4), at(11)]) {
    clock.t = time;
    const review = play(vs, clock, vs.start("middle", "review"));
    assert.equal(review.summary.verdict, "pass");
    boxes.push(review.summary.boxAfter);
  }
  assert.deepEqual(boxes, [1, 2, 3, 4]);
  return { ...system, setId };
}

test("10.3 a set answered all wrong drops two boxes a round, never below 0, is redone the next day, and its words turn hard", () => {
  const level = "middle";
  const { vs, clock, setId } = setInBox4();
  const set = () => vs.state.sets[setId];
  const boxes = [set().box];
  clock.t = at(25);
  for (let round = 1; round <= 4; round += 1) {
    const review = vs.start(level, "review", { setId });
    assert.ok(review, `round ${round}: the set is due`);
    play(vs, clock, review, () => false);
    assert.equal(review.summary.verdict, "fail", `round ${round}`);
    boxes.push(review.summary.boxAfter);
    assert.deepEqual(review.summary.redo, { kind: "redo", on: dayKey(addDays(clock.t, 1)) }, `round ${round}: redo tomorrow`);
    assert.equal(vs.start(level, "redo"), null, `round ${round}: the redo waits for tomorrow`);
    clock.t = addDays(clock.t, 1) + 9 * HOUR;
    const redo = vs.start(level, "redo");
    assert.ok(redo, `round ${round}: the redo is ready the next day`);
    const types = itemsOf(redo).map((item) => item.type);
    assert.ok(types[0] !== "T7" && types.at(-1) === "T7", `round ${round}: the missed items, then a speed round`);
    play(vs, clock, redo, () => false);
    if (round === 1) {
      const hardIds = set().members.filter((id) => vs.state.words[id].hard);
      assert.ok(hardIds.length > 0, "two knowledge errors in a row make a word hard");
      for (const id of hardIds) {
        const { since, plan } = vs.state.words[id].hard;
        assert.equal(dayNumber(since), dayNumber(clock.t), id);
        assert.deepEqual(plan.map((day) => day - dayNumber(since)), [0, 1, 4], `${id}: three spaced repeats`);
      }
      clock.t = at(27);
      assert.equal(vs.today(level).tasks.hard.count, hardIds.length, "the repeats come back the next day");
      const guests = vs.planSet(level, clock.t).guests;
      const first = guests.slice(0, Math.min(hardIds.length, guests.length));
      assert.ok(first.length > 0 && first.every((id) => hardIds.includes(id)), "and are the first guests of the next new set");
    }
    clock.t = Math.max(clock.t, set().dueAt + 60000);
  }
  assert.deepEqual(boxes, [4, 2, 0, 0, 0]);
});

test("10.4 a box 4 word away for six days is not a probe; on day 7 it is, and on day 8 it weighs more", () => {
  const level = "middle";
  const { vs, clock, setId } = setInBox4();
  const { members, box, dueAt } = vs.state.sets[setId];
  assert.equal(box, 4);
  assert.equal(dueAt, at(25, 0), "not due again before day 25");
  const away = members.filter((id) => dayNumber(vs.state.words[id].lastSeen) === dayNumber(at(11)));
  assert.equal(away.length, members.length, "every word was last seen at the day 11 review");
  const weights = (day) => {
    const probe = new Map(vs.checkPools(level, at(day)).probe.map(({ id, weight }) => [id, weight]));
    return [...new Set(away.map((id) => probe.get(id) ?? 0))];
  };
  assert.deepEqual(weights(17), [0], "six days away");
  assert.deepEqual(weights(18), [1], "seven days away");
  assert.deepEqual(weights(19), [1.5], "eight days away");
  clock.t = at(19);
  const check = vs.start(level, "check");
  const probes = check.queue.filter((step) => step.type === "item" && step.probe);
  assert.ok(probes.length > 0, "the check asks probe words");
  play(vs, clock, check);
  assert.deepEqual(vs.report(level).probes.at(-1), { from: dayKey(at(13)), to: dayKey(at(19)), answered: probes.length, accuracy: 1 });
});

test("10.5 a set that knows its synonyms but not its meanings is a half pass: no box up, reviewed again tomorrow", () => {
  const counted = (ability, correct) => ({ ability, correct, error: correct ? null : "E1", reversal: false, counted: true });
  const results = [
    ...Array.from({ length: 6 }, () => counted("C1", true)),
    ...Array.from({ length: 4 }, () => counted("C1", false)),
    ...Array.from({ length: 10 }, () => counted("C2", true))
  ];
  assert.equal(judgeSet(results).verdict, "half");
  const { vs, clock } = makeSystem();
  learnSet(vs, clock);
  clock.t = at(0, 14);
  const review = vs.start("middle", "review");
  const abilities = new Set(itemsOf(review).map((item) => item.ability));
  assert.ok(abilities.has("C1") && abilities.has("C2"), [...abilities].join());
  play(vs, clock, review, (step) => step.item?.ability !== "C1");
  assert.equal(review.summary.verdict, "half");
  assert.deepEqual([review.summary.boxBefore, review.summary.boxAfter], [0, 0]);
  assert.equal(review.summary.dueAt, at(1, 0));
  assert.equal(vs.start("middle", "review"), null, "not again today");
  clock.t = at(1);
  assert.ok(vs.start("middle", "review"), "but again tomorrow");
});

// --- Boxes, hard words and learning -------------------------------------------------------------

test("a pass with errors keeps the box and comes back sooner; passing box 5 retires the set (section 6.2)", () => {
  const time = at(3, 15);
  const fresh = (box) => ({ box, passes: 0, dueAt: null, mastered: false, redo: null });
  let set = fresh(3);
  assert.deepEqual(applyVerdict(set, "pass-errors", time), { boxBefore: 3, boxAfter: 3 });
  assert.equal(set.dueAt, addDays(time, 4), "0.6 of seven days, from midnight");
  set = fresh(0);
  applyVerdict(set, "pass-errors", time);
  assert.equal(set.dueAt, time + 0.17 * 0.6 * DAY_MS);
  set = fresh(5);
  assert.deepEqual(applyVerdict(set, "pass", time), { boxBefore: 5, boxAfter: 5 });
  assert.deepEqual([set.mastered, set.dueAt, set.passes], [true, null, 1]);
});

test("a hard word is repeated today, tomorrow and on the fourth day; a miss at the last repeat starts again", () => {
  const word = emptyWord();
  const answer = (ok, time, error = ok ? null : "E1") => recordAttempt(word, { ok, error, kind: "T1def", ability: "C1" }, time);
  answer(false, at(0, 9));
  answer(false, at(0, 9), "E7");
  answer(false, at(0, 9), "E6");
  assert.equal(word.hard, null, "timeouts and sentence-logic slips do not count");
  answer(false, at(0, 10));
  assert.deepEqual(word.hard.plan, [0, 1, 4].map((offset) => dayNumber(at(offset))));
  answer(true, at(0, 11));
  answer(true, at(0, 12));
  answer(true, at(1));
  answer(true, at(3));
  assert.deepEqual(word.hard.done.map((entry) => entry.day), [0, 1].map((offset) => dayNumber(at(offset))), "one repeat a day, none early");
  answer(false, at(4));
  assert.deepEqual(word.hard.plan, [5, 6, 9].map((offset) => dayNumber(at(offset))));
  for (const day of [5, 6, 9]) answer(true, at(day));
  assert.equal(word.hard, null);
  assert.equal(word.attempts.length, 4, "only the latest answers are kept");
});

test("learning ends in box 0 with a review four hours later; a missed sentence stage means learning again tomorrow", () => {
  const { vs, clock } = makeSystem();
  const learnt = learnSet(vs, clock);
  assert.equal(learnt.summary.verdict, "learnt");
  assert.equal(learnt.summary.boxAfter, 0);
  assert.equal(learnt.summary.dueAt, clock.t + 0.17 * DAY_MS);
  const other = makeSystem();
  const missed = learnSet(other.vs, other.clock, "middle", (step) => step.item?.type !== "T3");
  assert.equal(missed.summary.verdict, "relearn");
  assert.deepEqual(missed.summary.redo, { kind: "relearn", on: dayKey(at(1)) });
  assert.equal(other.vs.start("middle", "relearn"), null, "not before tomorrow");
  other.clock.t = at(1);
  assert.deepEqual(other.vs.today("middle").tasks.learn.blocked, { reason: "relearn", count: 1 });
  const again = other.vs.start("middle", "relearn");
  assert.equal(again.stage, "L1", "the words are not asked whether they are known again");
  play(other.vs, other.clock, again);
  assert.equal(again.summary.verdict, "learnt");
});

test("a new set waits while three sets are in box 0, and while reviews are due", () => {
  const { vs, clock } = makeSystem();
  for (let count = 0; count < 3; count += 1) learnSet(vs, clock);
  assert.deepEqual(vs.today("middle").tasks.learn.blocked, { reason: "unsettled", count: 3 });
  assert.equal(vs.start("middle", "learn"), null);
  clock.t += 4.2 * HOUR;
  assert.deepEqual(vs.today("middle").tasks.learn.blocked, { reason: "review", count: 3 });
  for (let count = 0; count < 3; count += 1) assert.equal(play(vs, clock, vs.start("middle", "review")).summary.verdict, "pass");
  assert.equal(vs.today("middle").tasks.learn.blocked, null);
  assert.ok(vs.start("middle", "learn"));
});

test("the daily check never gives a word a question type it had in the last 24 hours (section 5.4)", () => {
  const { vs, clock } = makeSystem();
  learnSet(vs, clock);
  clock.t = at(0, 14);
  const before = structuredClone(vs.state.words);
  const items = itemsOf(vs.start("middle", "check"));
  assert.ok(items.length >= 15, `${items.length} items`);
  for (const item of items) {
    const type = item.kind.startsWith("T5") ? "T5" : item.kind;
    for (const id of item.words) assert.ok((before[id].lastByType[type] ?? 0) <= clock.t - 24 * HOUR, `${id} had ${type} today`);
  }
});

// --- Storage and the report ----------------------------------------------------------------------

test("the state survives a reload; damaged, foreign or blocked storage gives a clean start", () => {
  const { vs, clock, store } = makeSystem();
  learnSet(vs, clock);
  assert.equal(vs.setExamDate("2026-02-30"), false, "not a real date");
  assert.equal(vs.setExamDate("2026-01-15"), true);
  assert.equal(vs.today("middle").examDays, 10);
  const copy = createVocabSystem({ library, store, now: () => clock.t, seed: 7 });
  assert.deepEqual(copy.state, JSON.parse(JSON.stringify(vs.state)));
  assert.deepEqual(copy.today("middle"), vs.today("middle"));
  assert.equal(vs.setExamDate(""), true);
  assert.equal(vs.today("middle").examDays, null);

  assert.deepEqual(normalizeState(null), { version: STATE_VERSION, examDate: null, words: {}, sets: {}, log: [], days: {} });
  assert.deepEqual(normalizeState({ ...copy.state, version: STATE_VERSION + 1 }).sets, {}, "another version is not read");
  const junk = normalizeState({
    version: STATE_VERSION,
    examDate: "next week",
    words: { comply: { set: "s1", attempts: [1, { t: 1, ok: true }], latest: { C1: { ok: true, t: 1 }, C4: { ok: false, t: 1 } }, hard: { plan: "soon" } }, broken: 4 },
    sets: { s1: { id: "s1", level: "middle", members: ["comply"], box: 2 }, s2: { id: "s9", level: "middle", members: ["x"] }, s3: { id: "s3", level: "middle", members: [] } },
    days: { middle: { "2026-01-05": { answered: 3.7, errors: { E1: -2 } }, yesterday: { answered: 1 } } },
    log: [null, { t: 1 }, "x"]
  });
  assert.equal(junk.examDate, null);
  assert.deepEqual(Object.keys(junk.words), ["comply"]);
  assert.deepEqual(junk.words.comply.attempts, [{ t: 1, ok: true }]);
  assert.deepEqual(Object.keys(junk.words.comply.latest), ["C1"]);
  assert.equal(junk.words.comply.hard, null);
  assert.deepEqual(Object.keys(junk.sets), ["s1"]);
  assert.equal(junk.sets.s1.box, 2);
  assert.deepEqual(Object.keys(junk.days.middle), ["2026-01-05"]);
  assert.deepEqual([junk.days.middle["2026-01-05"].answered, junk.days.middle["2026-01-05"].errors.E1], [3, 0]);
  assert.deepEqual(junk.log, [{ t: 1 }]);

  const fail = (message) => () => {
    throw new Error(message);
  };
  const blocked = createVocabSystem({ library, store: { read: fail("blocked"), write: fail("full") }, now: () => clock.t, seed: 7 });
  assert.deepEqual(blocked.state.sets, {});
  assert.equal(learnSet(blocked, clock).summary.verdict, "learnt", "a full or blocked store does not stop a session");
});

test("the weekly report adds up the days: answers, abilities, boxes, coverage and the predicted level", () => {
  const { vs, clock } = makeSystem();
  const sessions = [learnSet(vs, clock)];
  clock.t = at(0, 14);
  sessions.push(play(vs, clock, vs.start("middle", "review")));
  const report = vs.report("middle");
  const { members } = vs.state.sets[sessions[0].setId];
  const bank = library.model("middle").records.length;
  assert.equal(report.answered, sessions.reduce((sum, session) => sum + session.summary.answered, 0));
  assert.deepEqual(report.coverage, { words: members.length, of: bank, share: members.length / bank });
  assert.deepEqual(report.retention, { words: 0, of: members.length, share: 0 }, "no set has reached box 3 yet");
  assert.deepEqual(report.boxes, { learning: 0, relearn: 0, mastered: 0, byBox: [0, 1, 0, 0, 0, 0] });
  for (const ability of ["C1", "C2", "C4"]) {
    assert.ok(report.abilities[ability].answered > 0 && report.abilities[ability].accuracy === 1, `${ability}: ${JSON.stringify(report.abilities[ability])}`);
  }
  assert.equal(report.predicted, null, "far from 80% of any level's words");
});
