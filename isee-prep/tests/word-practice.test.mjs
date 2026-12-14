import { test } from "node:test";
import assert from "node:assert/strict";
import { GLOSSARY } from "../assets/data.mjs";
import { LEVELS } from "../assets/taxonomy.mjs";
import {
  QUESTION_TYPES,
  BLANK,
  seededRng,
  wordForms,
  findForms,
  blankSentence,
  antonymsOf,
  sameFamily,
  singleWordSynonyms,
  createWordBank,
  createContext,
  buildQuestion,
  buildSession,
  eligibility,
  summarizeEligibility
} from "../assets/word-practice.mjs";

const bank = createWordBank(GLOSSARY);
const inLevel = (level) => GLOSSARY.filter((term) => term.kind === "vocab" && (term.level === level || term.alsoLevels?.includes(level)));
const lower = (text) => text.toLowerCase();

test("regular spellings of a word are recognised inside sentences", () => {
  assert.deepEqual(findForms("The school banned skateboards.", "ban").map((hit) => hit.text), ["banned"]);
  assert.deepEqual(findForms("The crowd sweltered in July.", "swelter").map((hit) => hit.text), ["sweltered"]);
  assert.deepEqual(findForms("They were vying for first place.", "vie").map((hit) => hit.text), ["vying"]);
  assert.deepEqual(findForms("Prices were plummeting fast.", "plummet").map((hit) => hit.text), ["plummeting"]);
  assert.deepEqual(findForms("She tried and tried again.", "try").map((hit) => hit.text), ["tried", "tried"]);
  assert.ok(wordForms("blasé").has("blasés"));
  assert.deepEqual(findForms("Nothing here.", "ban"), []);
  assert.deepEqual(findForms("An abandonment notice.", "abandon").length, 0, "a different word that merely starts with the headword is not a form of it");
});

test("a blanked sentence hides every form and does not leak the vowel sound of the word", () => {
  const sentence = "An apprehensive student felt apprehensive about a test.";
  const blanked = blankSentence(sentence, findForms(sentence, "apprehensive"));
  assert.equal(blanked, `A(n) ${BLANK} student felt ${BLANK} about a test.`);
  assert.equal(findForms(blanked, "apprehensive").length, 0);
  assert.equal(blankSentence("He saw an ox.", findForms("He saw an ox.", "ox")), `He saw a(n) ${BLANK}.`);
});

test("opposites are read from notes in their different phrasings", () => {
  const note = (noteEn, en = "word") => antonymsOf({ en, noteEn });
  assert.deepEqual(note("Very careful. Opposite: careless."), ["careless"]);
  assert.deepEqual(note("Opposite: peaceful or gentle. More text."), ["peaceful", "gentle"]);
  assert.deepEqual(note("Opposite: decelerate (slow down)."), ["decelerate"]);
  assert.deepEqual(note("Opposite: “help” or assist; also more."), ["help", "assist"]);
  assert.deepEqual(note("Opposite: a modest person."), []);
  assert.deepEqual(note("Opposite: word.", "word"), [], "a word is never its own opposite");
  assert.deepEqual(note("No opposite is named here."), []);
});

test("spelling variants of one word count as the same family", () => {
  assert.ok(sameFamily("approximate", "approximately"));
  assert.ok(sameFamily("major", "majority"));
  assert.ok(sameFamily("bewilder", "bewildered"));
  assert.ok(!sameFamily("abate", "abundant"));
  assert.ok(!sameFamily("careful", "careless"), "an opposite is not a spelling variant");
  assert.ok(!sameFamily("glad", "happy"));
});

test("question building covers the glossary and each question is well-formed (all levels, several seeds)", () => {
  const stats = {};
  for (const level of LEVELS.map((item) => item.id)) {
    const terms = inLevel(level);
    for (const seed of [1, 2, 3]) {
      const ctx = createContext(bank, terms, seededRng(seed));
      for (const term of terms) {
        const can = eligibility(ctx, term);
        for (const type of QUESTION_TYPES) {
          const question = buildQuestion(ctx, term, type);
          const key = `${level}:${type}`;
          stats[key] ??= { eligible: 0, built: 0 };
          if (seed === 1 && can[type]) stats[key].eligible += 1;
          if (!question) continue;
          if (seed === 1) stats[key].built += 1;
          assert.ok(can[type], `${term.en}: a ${type} question was built for an ineligible word`);
          assert.equal(question.type, type);
          assert.equal(question.word, term.en);
          assert.equal(question.id, `${type}:${term.en}`);
          assert.equal(question.choices.length, 4, `${question.id} needs four choices`);
          assert.equal(new Set(question.choices.map(lower)).size, 4, `${question.id} has repeated choices: ${question.choices}`);
          assert.ok(question.choices.every((choice) => typeof choice === "string" && choice.trim() === choice && choice.length >= 2));
          assert.ok(Number.isInteger(question.answer) && question.answer >= 0 && question.answer < 4);
          const correct = question.choices[question.answer];
          if (type === "sentence") {
            assert.equal(correct, term.en);
            assert.ok(question.stem.includes(BLANK), `${question.id} lost its blank`);
            assert.equal(findForms(question.stem, term.en).length, 0, `${question.id} still shows the word`);
            assert.ok(question.stem.replace(/\(n\)/g, "").length > BLANK.length + 15);
          } else {
            assert.equal(question.stem, term.en);
            assert.equal(question.pos, term.pos.split("/")[0]);
            assert.ok(singleWordSynonyms(term).includes(correct), `${question.id}: "${correct}" is not a recorded synonym of the word`);
          }
        }
      }
    }
  }
  const rate = (key) => stats[key].built / stats[key].eligible;
  for (const level of ["lower", "middle", "upper"]) {
    assert.ok(rate(`${level}:sentence`) > 0.99, `${level} sentence coverage ${rate(`${level}:sentence`)}`);
    assert.ok(rate(`${level}:synonym`) > 0.95, `${level} synonym coverage ${rate(`${level}:synonym`)}`);
  }
  assert.ok(stats["middle:sentence"].built >= 1000);
  assert.ok(stats["middle:synonym"].built >= 1000);
});

test("only the two ISEE Verbal Reasoning item types are asked: never an antonym question", () => {
  const terms = inLevel("middle");
  const ctx = createContext(bank, terms, seededRng(4));
  const withOpposite = terms.filter((term) => antonymsOf(term).length);
  assert.ok(withOpposite.length > 190, "the notes still name opposites");
  assert.ok(withOpposite.every((term) => buildQuestion(ctx, term, "opposite") === null));
  assert.deepEqual(buildSession(ctx, { terms, types: ["opposite"], count: 5 }), []);
  assert.deepEqual(Object.keys(eligibility(ctx, withOpposite[0])).sort(), ["sentence", "synonym"]);
  const mixed = buildSession(ctx, { terms: withOpposite, count: 20 });
  assert.equal(mixed.length, 20);
  assert.ok(mixed.every((question) => question.type === "synonym" || question.type === "sentence"), mixed.map((question) => question.type).join());
});

test("no wrong choice is a recorded synonym of the answer", () => {
  const terms = inLevel("middle");
  for (const seed of [11, 12, 13, 14]) {
    const ctx = createContext(bank, terms, seededRng(seed));
    for (const term of terms) {
      const own = lower(term.en);
      for (const type of QUESTION_TYPES) {
        const question = buildQuestion(ctx, term, type);
        if (!question) continue;
        const wrong = question.choices.filter((_, index) => index !== question.answer).map(lower);
        const correct = lower(question.choices[question.answer]);
        if (type === "sentence") {
          for (const choice of wrong) assert.ok(!bank.equivalent(own).has(choice), `${question.id}: "${choice}" is a synonym of ${term.en}`);
        } else {
          const blocked = new Set([...bank.equivalent(own), ...bank.equivalent(correct)]);
          for (const choice of wrong) assert.ok(!blocked.has(choice), `${question.id}: "${choice}" is related to the answer`);
        }
      }
    }
  }
});

test("distractors share the word's part of speech and never come from the sentence itself", () => {
  const terms = inLevel("middle");
  const byName = new Map(GLOSSARY.filter((term) => term.kind === "vocab").map((term) => [lower(term.en), term]));
  const ctx = createContext(bank, terms, seededRng(21));
  let checked = 0;
  for (const term of terms) {
    const question = buildQuestion(ctx, term, "sentence");
    if (!question) continue;
    const pos = term.pos.split("/")[0];
    const sentenceWords = new Set(term.exampleEn.toLowerCase().match(/[a-zà-ÿ'’-]+/g));
    for (const choice of question.choices) {
      assert.equal(byName.get(lower(choice)).pos.split("/")[0], pos, `${question.id}: ${choice} has another part of speech`);
      if (choice !== term.en) assert.ok(!sentenceWords.has(lower(choice)), `${question.id}: ${choice} already appears in the sentence`);
    }
    checked += 1;
  }
  assert.ok(checked > 1000);
});

test("sessions are deterministic for a seed, use distinct words and honour the chosen types", () => {
  const terms = inLevel("middle");
  const make = (seed, options) => buildSession(createContext(bank, terms, seededRng(seed)), { terms, ...options });
  const first = make(5, { count: 12 });
  assert.deepEqual(first, make(5, { count: 12 }));
  assert.notDeepEqual(first.map((question) => question.id), make(6, { count: 12 }).map((question) => question.id));
  assert.equal(first.length, 12);
  assert.equal(new Set(first.map((question) => question.word)).size, 12);
  assert.deepEqual(new Set(first.map((question) => question.type)), new Set(QUESTION_TYPES), "a mixed session uses every type");
  for (const type of QUESTION_TYPES) {
    const only = make(7, { count: 10, types: [type] });
    assert.equal(only.length, 10);
    assert.ok(only.every((question) => question.type === type));
  }
  assert.deepEqual(make(1, { count: 5, types: [] }), []);
});

test("a session never repeats a word and shrinks to what the word list can supply", () => {
  const terms = inLevel("middle");
  const few = terms.slice(0, 3);
  const session = buildSession(createContext(bank, terms, seededRng(9)), { terms: few, count: 10 });
  assert.ok(session.length <= 3 && session.length >= 1);
  assert.equal(new Set(session.map((question) => question.word)).size, session.length);
  assert.deepEqual(buildSession(createContext(bank, terms, seededRng(9)), { terms: [], count: 10 }), []);
});

test("eligibility totals add up", () => {
  const terms = inLevel("middle");
  const ctx = createContext(bank, terms, seededRng(1));
  const totals = summarizeEligibility(ctx, terms);
  assert.equal(totals.words, terms.length);
  assert.ok(totals.sentence === terms.length && totals.synonym > 1000);
});
