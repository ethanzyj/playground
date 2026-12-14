# ISEE Prep

A bilingual (English / 中文) study site for the Independent School Entrance
Examination (ISEE), built with the same design, structure and sign-in as
`amc10-prep`. Published at https://ethanzyj.github.io/playground/isee/.

Run it from this folder with `python3 -m http.server 8000 --bind 127.0.0.1`
(or `npm run serve`), then open http://127.0.0.1:8000. There is nothing to
install or build: the site is plain ES modules. Math rendering uses MathJax from
a CDN and needs an internet connection. Tests need Node.js 20 or later
(`npm test`).

## Sign in (same accounts as AMC 10)

The site asks you to sign in first, with the **same username and password as
the AMC 10 site** (both use one Supabase project; see
[Accounts and cloud sync](#accounts-and-cloud-sync)). The language, theme and
level controls stay usable on the sign-in screen.

## Choose your level

The ISEE has three levels. The **Level** dropdown in the top bar (next to the
language switch) picks which one you are working on; **Middle Level** (grades
7–8) is the default and the choice is remembered. It controls everything on
every tab:

- **Study Guide**: only the concepts tested at that level (Lower has no
  quantitative comparisons, for example), with progress counts for that level.
- **Quiz**: opens the selected level's question bank, with timed practice at
  that level's pace. Switch to vocabulary drills or open the level's official
  sample test from the same tab. The dropdown is locked while a timed test runs.
- **Glossary** and **Topic Map**: the shared math and reading
  terms plus that level's vocabulary words.
- **Vocab System**: that level's vocabulary words and its own sets, reviews and
  report. Switching the level ends a round in progress.
- **Essay practice**, the **exam facts** card and the **official sample test
  links** follow the level too.

The last dropdown option, **All Levels**, shows the three levels together
(grades 5–12): every concept, term, vocabulary word, question-bank problem,
essay prompt and official sample test link, with level chips marking where
each item belongs. Timed practice and the Vocab System work on one level at a
time (a test needs one level's pace, and the word sets and review boxes are
kept per level), so under All Levels they show three buttons to pick the level
to study.

Links can pick a level directly (`?level=lower|middle|upper|all`); links to a
problem, term or concept switch to the level that contains it (and stay on All
Levels when that is selected). `?view=quiz`
and the older `?view=problems` open the question bank; `?view=words` opens
vocabulary drills inside Quiz.

## Where the problems come from

Real ISEE test forms are **secure and are never released** by the test owner,
so past ISEE exams from the
last ten years do not exist publicly and are not included here. Instead:

- All problems, passages, essay prompts, vocabulary and study notes were written
  for this site (original, not copied from any test or prep book). They follow
  the published ISEE blueprint: the sections, question types, item counts and
  timings for each level. Every answer key was re-solved independently, without
  the key, and matched.
- The Middle Level word selection follows the public word list at
  https://www.piqosity.com/isee-middle-level-vocabulary-list/ (the words only).
  Every definition, example sentence, synonym and Chinese translation was
  written for this site, and an independent review pass checked the entries.
  Words from that list that already existed as math or reading/writing terms
  (such as *equation* or *antagonist*) keep their existing entries.
- **Quiz** links directly to the official online sample test for the selected
  level. The question bank also links to the official guides and preparation
  page. These materials stay on the publisher's site, not in the local bank.
- Difficulty labels, level emphasis and pacing advice are study aids, not
  official statements.

## What is included

At a glance: **417 practice problems** (Lower 84, **Middle 222**, Upper 111,
with 15 reading passages), **38 study concepts**, **1,670 glossary entries**
(1,283 vocabulary words; **about 1,050 at Middle Level**) and **15 essay
prompts**. Middle Level has the deepest bank: 222 problems, more than the 160
questions of one real test.

| Area | Content |
| --- | --- |
| **Study Guide** | Exam overview and strategy, then one lesson per topic: Verbal Reasoning, Quantitative Reasoning, Reading Comprehension, Mathematics Achievement and the Essay. Each concept has key points, formulas, steps, a worked example and a self-check list, in English and Chinese. |
| **Quiz: Question bank** | Original multiple-choice practice: synonyms, sentence completions, quantitative word problems, quantitative comparisons (Middle/Upper), reading passages with questions, and Mathematics Achievement. Filter by section, type, difficulty, concept, answer status and review list. Every problem has a bilingual explanation. |
| **Timed practice** | A test mode that uses the real ISEE pace for the chosen section (or a short mixed set). The deadline is wall-clock based, survives reloads, submits at zero, then shows a score, a breakdown by concept and the full explanations. Wrong answers are added to the review list. |
| **Essay practice** | Age-appropriate essay prompts for each level with a 30-minute writing timer, word count and autosaved drafts. The real essay is unscored and sent to schools, so there is no automatic grading. |
| **Glossary** | Math terms, vocabulary by level (A–Z, with part of speech, example sentence and synonyms; a word taught at more than one level shows every level chip) and literary terms, searchable and filterable. Every English headword has a speaker button that plays a recorded pronunciation in a warm, natural voice (see "Pronunciation recordings" below); a word without a recording, or a browser that cannot play it, uses the browser's built-in speech synthesis instead (the button is hidden when neither is available). Terms are linked inside lessons and explanations with hover/tap tooltips. |
| **Vocab System** | A daily vocabulary plan that follows an ISEE vocabulary methodology: the level's words are learnt in fixed sets of about 25 through five stages, reviewed on a spaced schedule, practised in a short daily check and repeated when they turn out hard, with a weekly report. See [Vocab System](#vocab-system) below. |
| **Topic Map** | An overview of every topic, concept and linked vocabulary. |
| **Quiz: Vocabulary drills** | Practise synonyms and sentence completion using the selected level's glossary. Choose a question type, theme, word pool and 5, 10 or 20 questions. Each answer reveals a word card with pronunciation and a mastery control. Replay missed words from the results page. |
| **Progress** | Mark concepts and vocabulary as mastered; tag each problem as "need help understanding", "need a starting point" or "have an approach"; answer history with accuracy by section; a Review collection (wrong answers are added automatically); and a JSON progress export (all levels). |

Other details: dark mode, an English/中文/bilingual switch, deep links
(`?concept=`, `?problem=`, `?term=`, `?view=`, `?level=`), and a layout that
works on phones.

## Vocab System

The **Vocab System** tab turns the chosen level's vocabulary into a daily plan.
It follows the methodology document "ISEE 词汇学习系统 · 方法论文档" (v1.0). The
choices the document leaves open, and the places where the site differs from
it, are listed at the end of this section.

- **Daily plan.** The tasks are listed in order: relearning a set and redoing
  missed review items first, then due reviews, then a new set, the daily check
  and hard words. A new set opens only when the tasks above it are done and
  fewer than three sets are still unsettled (in box 0, or waiting for a redo or
  a relearn). An optional test date shows a countdown.
- **Words.** A word takes part when it has a short English definition, a
  connotation (+, − or 0) and at least one synonym. Definitions, connotations,
  word parts and confusable words are in `assets/content/vocab-notes.mjs` and
  `assets/content/word-roots.mjs`. Every vocabulary word qualifies (Middle
  Level: 1,052). The frequency tier is the word's third of the level by everyday
  frequency (tier 1 is the most common). The frequencies are Zipf values from
  [wordfreq](https://github.com/rspeer/wordfreq) 3.1.1 by Robyn Speer, whose
  data is licensed under
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); so is
  `assets/content/vocab-frequency.mjs`, which lists wordfreq's sources in its
  header.
- **Sets.** A set has about 25 words (20 to 30), and once started it never
  changes. Its new words come from tiers at most one apart. Headwords linked as
  synonyms form synonym groups of up to five words, and a group is never split.
  Confusable words (*adapt* / *adept*) share a set where possible. No real root
  appears in more than two words of a set, except when a hard word joins (see
  below). Up to 10 review words from earlier
  sets are mixed in: hard words due for a repeat, then up to 4 recent mistakes
  and up to 6 due words. They never count toward the set's result. A set that
  runs short is topped up from the level below.
- **Five stages of a new set.**
  - L0 Pre-check: words you already know skip their card.
  - L1 Encode: a card with a short definition, synonyms, connotation, word
    parts and an example.
  - L2 Recall: think of the meaning and a synonym, then check yourself; a miss
    shows the card again and comes back up to three times.
  - L3 Tell apart: synonym, connotation, word-part and confusable-pair
    questions.
  - L4 In context: a sentence-completion question per word, plus three short
    writing prompts (saved with your progress, not graded).

  Sentence questions (C4) at 80% or more put the set in box 0; otherwise the
  whole set is learnt again the next day.
- **Review boxes.** Each set, not each word, sits in a box. A set in box 0
  comes back after 4 hours; boxes 1 to 5 wait 1, 3, 7, 14 and 30 days. A review
  asks one question per word (meaning, synonym or sentence, taking turns) plus
  one per confusable pair. It is judged on four skills: meaning (C1, target
  90%), synonyms (C2, 85%), sentences (C4, 80%) and confusable pairs (C5, 75%).
  A skill tested on fewer than 10 questions may have one miss.
  - **Pass:** all four targets reached with no knowledge mistakes. The set
    moves up a box; a pass in box 5 means mastered.
  - **Pass with mistakes:** all four targets reached, with some knowledge
    mistakes. The set stays in its box and comes back after 0.6 of the usual
    wait.
  - **Half pass:** only C1 short. The set stays in its box and comes back the
    next day.
  - **Fail:** anything else, and any reversed connotation (+ taken for − or the
    other way round). The set drops two boxes (not below box 0). The next day
    you redo the missed items, then a speed round over the whole set (10
    seconds a word).

  Knowledge mistakes show that a word is not known yet: a wrong meaning (E1),
  connotation (E2), synonym (E3), confusable pair (E4) or word part (E5). A
  sentence-logic slip (E6) or running out of time (E7) is not one.
- **Hard words.** Two knowledge mistakes in a row make a word hard. It is
  repeated the same day, the next day and four days later; if the last repeat
  is wrong, the plan starts again the next day. A new set started while a
  repeat is due takes the word in as a review word.
- **Daily check.** About 1.75 questions per new word learnt that day, at most
  60. On a day without new words it is the average size of the last three
  days' checks, but at least 15. It mixes missed words (45%), due words (40%)
  and retention probes (15%): words not seen for a week whose set has passed
  two reviews. A word never gets a question type it had in the last 24 hours.
- **Weekly report.** Coverage, long-term retention, a predicted level, accuracy
  per skill, mistake types, retention probes, speed, words known by level and
  sets by box.
- **Progress** is kept in this browser: separately for each signed-in account,
  and once more for use without signing in. It is not synced to the account.
  "Reset Vocab System progress" (click twice) erases it for every level. A
  round that is left picks up at the start of the stage you were on.

Choices the document leaves open:

- Section 1 gives targets for connotation (C3, 90%) and word parts (C6, 70%),
  but the pass rule in section 5.5 leaves them out. The site reports both
  against those targets and does not use them to decide a pass. A reversed
  connotation still fails a review.
- Section 6.2 describes a pass with one or two mistakes. A pass with more
  mistakes is treated the same way.
- Section 3.2 says hard words must join a set, and section 3.3 allows at most
  two words with one root. When the two clash, the hard word joins. Any other
  review word that would make a third word with one root gives up its place.
- Follow-up questions after a mistake are practice and never count toward a
  result.

Where the site differs from the document:

- **Questions.**
  - 4 choices, as on the real ISEE (5 when two answers are picked); the
    document asks for 5.
  - No collocation distractors: the word entries have no collocations.
  - L2 recall is self-checked; there is no typed answer.
  - The odd-one-out word-part question also gives the root's meaning.
- **24-hour rule.** It is strict in the daily check. In learning and reviews, a
  type the word had in the last 24 hours is used only when no other type fits.
- **Confusable words in different sets.** Seven of the 83 Middle pairs are in
  different sets: *adept* / *inept*, *announce* / *renounce*, *aspire* /
  *inspire*, *deficient* / *efficient*, *deficient* / *proficient*, *insist* /
  *persist* and *presume* / *resume*. One set would hold too many words of
  their root, or too many linked words.
- **Remedies after a mistake.**
  - E1 shows the card again but adds no new example sentence.
  - E4 brings one more T6 question, not two, and no contrast sentences.
  - E6 adds no logic-connector drill and still counts against C4.
  - E7 adds no speed drill; it is left out of scores.
- **Test date.** It also enters the priority formula of section 6.3, but that
  term lifts every word by the same amount, so it does not change what comes
  up. The appendix's short-sprint variant (for one to two months of
  preparation: skip tier-3 words and keep only T1, T2 and T4 questions plus the
  mistake follow-up) is not automated.
- **Storage.** Progress stays in the browser, as described above.

## Accounts and cloud sync

Sign-in is shared with the AMC 10 site:

- Both sites use the Supabase project in `assets/cloud-config.mjs` (public
  browser credentials only; never put a secret or service-role key there).
  A username `name` signs in as `name@users.amc10-prep.invalid`, so one account
  works on both sites.
- Accounts are created by the project owner in Supabase **Authentication →
  Users** (confirmed users). The page cannot create accounts. "Email link"
  sign-in needs sign-ups or the recipient enabled and the site URL
  (`https://ethanzyj.github.io/playground/isee/`, plus
  `http://127.0.0.1:8000/` for local use) added under Authentication → URL
  Configuration → Redirect URLs.
- **One-time setup for progress sync:** run `supabase/isee-schema.sql` once in
  the Supabase SQL editor. It adds `isee_problem_progress`,
  `save_isee_problem_progress` and `isee_user_mastery` (own rows only, RLS on)
  and leaves the AMC 10 tables untouched. Until it has been run, the account
  menu says so and each account's progress is kept in this browser and uploads
  automatically once the tables exist.
- Synced to the account: concept and vocabulary mastery, the Review collection,
  problem marks (with conflict handling across devices) and answers. Kept per
  account in this browser only: a running timed test, essay drafts and Vocab
  System progress. The language, theme and level are per device.
- To run without sign-in (a fork, for example), empty `url` and
  `publishableKey` in `assets/cloud-config.mjs`; progress then stays in this
  browser only.

## Data and privacy

Without an account (or before the tables exist) progress is stored in the
browser's `localStorage` under `isee-` prefixed keys and never leaves the
device; clearing site data resets it. Signed-in progress is stored in the
account (row-level security limits every user to their own rows) with a copy in
the browser for offline use. Vocab System progress, including the answers
typed into its writing prompts, is only ever stored in the browser, separately
for each account.

## What was not carried over from AMC 10

The ISEE site omits AMC-specific features that do not apply: imported
real-exam PDFs, per-paper A/B test selection, quests and badges, and PDF problem
export.

## Project layout

```text
index.html               page shell (top bar: theme, level, language, account)
assets/
  app.mjs                main controller (study guide, glossary, map, deep links, account wiring)
  level-scope.mjs        which concepts, problems and terms belong to a level
  account.mjs            sign-in gate and account menu (shared with AMC 10)
  cloud-config.mjs       Supabase project (public browser credentials)
  cloud-progress.mjs     versioned sync of problem marks
  cloud-mastery.mjs      sync of mastery, review collection and answers
  vendor/supabase.mjs    bundled supabase-js (licenses in THIRD_PARTY_LICENSES.txt)
  explorer.mjs           Quiz question bank filters, cards, answer checking
  word-practice.mjs      vocabulary drill generator (synonym, sentence completion); DOM-free
  word-practice-view.mjs Quiz vocabulary drill screens (settings, questions, results)
  vocab-method.mjs       Vocab System settings, the word model, synonym groups and units; DOM-free
  vocab-items.mjs        Vocab System question types (T1–T8), grading and quiz ordering; DOM-free
  vocab-schedule.mjs     Vocab System sets, stages, review boxes, daily check and report; DOM-free
  vocab-system-view.mjs  Vocab System screens (today, steps, summary, report)
  speech.mjs             speaker buttons: play a word's recorded clip, or read it with the browser's speech synthesis
  audio-clips.mjs        generated list of the recorded headwords (do not edit by hand)
  audio/af_heart/        one small MP3 per glossary headword (generated)
  problem-view.mjs       problem, passage and explanation rendering
  test-mode.mjs          timed-practice logic (pace, scoring, session)
  test-panel.mjs         timed-practice UI
  essay-practice.mjs     essay prompts, timer, drafts
  progress.mjs           progress and accuracy helpers
  figures.mjs            tables, charts and safe SVG figures
  rich-text.mjs          escaping, TeX markers and glossary linking
  taxonomy.mjs           levels, sections, question types, topics, concepts
  data.mjs               assembles all content and numbers problems
  ui-text.mjs, i18n.mjs  interface strings and language handling
  content/               study notes, glossary, problems, passages, essay prompts
  content/vocab-notes.mjs     Vocab System notes per word (definition, connotation, word parts, confusable words)
  content/word-roots.mjs      prefixes, roots and suffixes used by the word-part questions
  content/vocab-frequency.mjs word frequencies from wordfreq (generated; CC BY-SA 4.0)
supabase/isee-schema.sql one-time database setup for account sync
tests/                   unit, render, cloud-sync and content-validation tests
scripts/bump-version.mjs cache-busting helper
scripts/generate-audio.py records the pronunciation clips (reads the headwords via scripts/audio-words.mjs)
scripts/word-frequency.py writes assets/content/vocab-frequency.mjs
```

## Adding or editing content

Content files export plain data (`TOPIC`/`CONCEPTS`, `GLOSSARY_ENTRIES`,
`PASSAGES`, `PROBLEMS`, `ESSAY_PROMPTS`). Strings are plain text that the app
escapes; use `\( ... \)` for TeX (write TeX with `String.raw`). Verbal
choices are alphabetical, synonym problems carry five glosses, and every
problem needs `explanationEn`/`explanationZh`; Mathematics Achievement and
word problems also need `stemZh`.

Check a single file while writing:

```sh
node tests/check-content-file.mjs assets/content/problems-reading-1.mjs
```

Vocabulary entries (`kind: "vocab"`) carry a part of speech, an example that
uses the word, and up to six synonyms. A word that is also taught at another
level lists it in `alsoLevels` (for example `alsoLevels: ["middle"]` on a Lower
word). The vocabulary drills in Quiz read the entries directly: the example sentence
becomes the fill-in question, and `synonyms` supply the synonym answers and
distractors. An opposite named in a note (`Opposite: careless.`, or
`Opposite: peaceful or gentle.` for two) is never asked about, since the ISEE has
no antonym questions; it is only offered now and then as a tempting wrong choice
in that word's synonym question.

Every vocabulary word also needs a study note in
`assets/content/vocab-notes.mjs` for the Vocab System: a short English
definition (at most 90 characters, without the word itself) and a connotation
(`+`, `-` or `0`). A note can also list word parts, which must exist in
`assets/content/word-roots.mjs` and be spelt in the word, and confusable words,
which must list the word back, share a level with it and not be its synonyms.
Each word also needs a frequency: re-run `scripts/word-frequency.py` (setup
steps are in the script). `npm test` reports any word that breaks these rules.

Then run all tests (unit, render, cloud sync and full content validation):

```sh
npm test
```

After adding or renaming a module, refresh the cache-busting stamp that is
appended to every local import so browsers load the new files:

```sh
npm run bump-version
```

`tests/validate-content.mjs` fails if the stamp is not uniform.

## Pronunciation recordings

The speaker buttons play pre-recorded clips so that every browser hears the
same warm voice; browsers' built-in voices vary a lot and are often robotic.
The clips are spoken by [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M),
an open-weight text-to-speech model (Apache-2.0 licence), in its American
voice `af_heart`. Where a word's sound depends on its part of speech
("minute", "rebel", "contrast"), the glossary's part of speech picks the
pronunciation. Each clip is a mono MP3 of about 6 KB in
`assets/audio/af_heart/`; `assets/audio-clips.mjs` lists the recorded words,
and `tests/validate-content.mjs` checks that the list and the files match.

After adding or renaming glossary headwords, record the new words (setup
steps are at the top of the script):

```sh
python scripts/generate-audio.py            # only words without a clip
python scripts/generate-audio.py --check    # also transcribe every clip with Whisper and list mismatches
```

`--force` re-records everything and `--only slug,slug` re-records chosen
words. `--check` transcribes each clip with Whisper (`small.en`) and lists the
clips whose transcript is close to the word neither in spelling nor in sound.
A word the model garbles can be given its own settings in the script's
`VARIANTS` table (a speed, a style vector, a closing mark, or a short lead-in
such as "Next word:" that is said first and cut off the clip) or hand-written
phonemes in `PHONEMES`; a word listed in `SKIP` is left to the browser's speech
synthesis. At present every headword has a clip that passes the check, and
`SKIP` is empty. Until a word is recorded, its button falls back to the
browser's speech synthesis.

## Publishing

The site is served by GitHub Pages from the `gh-pages` branch, in an `isee/`
folder next to the AMC 10 site. To publish, copy `index.html` and `assets/`
(including `assets/audio/`) into
`isee/` on that branch (replacing the old copy), commit and push it. Nothing is
built.

## Official resources

- Sample tests: https://iseelower.erblearn.org/, https://iseemiddle.erblearn.org/,
  https://iseeupper.erblearn.org/
- Preparation and test information:
  https://www.admission.org/assessments/isee/preparation
- The three level-specific "What to Expect" guides are linked from the
  Official practice block in the app (for the level you have selected).
