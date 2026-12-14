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
- **Problem Explorer** and **Timed practice**: only that level's problems, at
  that level's official pace. The dropdown is locked while a timed test runs.
- **Glossary**, **Word Practice** and **Topic Map**: the shared math and reading
  terms plus that level's vocabulary words.
- **Essay practice**, the **exam facts** card and the **official sample test
  links** follow the level too.

Links can pick a level directly (`?level=lower|middle|upper`); links to a
problem, term or concept switch to the level that contains it.

## Where the problems come from

Real ISEE test forms are **secure and are never released** by the test owner
(Enrollment Management Association, formerly ERB), so past ISEE exams from the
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
- The site links to the official free resources (sample tests, "What to
  Expect" guides, preparation pages) from the **Official practice** block on the
  Problem Explorer tab. Use those for the closest-to-real experience; they are
  copyrighted, so they are linked, not copied.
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
| **Problem Explorer** | Original multiple-choice practice: synonyms, sentence completions, quantitative word problems, quantitative comparisons (Middle/Upper), reading passages with questions, and Mathematics Achievement. Filter by section, type, difficulty, concept, answer status and review list. Every problem has a bilingual explanation. |
| **Timed practice** | A test mode that uses the real ISEE pace for the chosen section (or a short mixed set). The deadline is wall-clock based, survives reloads, submits at zero, then shows a score, a breakdown by concept and the full explanations. Wrong answers are added to the review list. |
| **Essay practice** | Age-appropriate essay prompts for each level with a 30-minute writing timer, word count and autosaved drafts. The real essay is unscored and sent to schools, so there is no automatic grading. |
| **Glossary** | Math terms, vocabulary by level (A–Z, with part of speech, example sentence and synonyms; a word taught at more than one level shows every level chip) and literary terms, searchable and filterable. Every English headword has a speaker button that plays a recorded pronunciation in a warm, natural voice (see "Pronunciation recordings" below); a word without a recording, or a browser that cannot play it, uses the browser's built-in speech synthesis instead (the button is hidden when neither is available). Terms are linked inside lessons and explanations with hover/tap tooltips. |
| **Word Practice** | Vocabulary drills built from the glossary entries for the chosen level, in the two question types of ISEE Verbal Reasoning: synonyms (pick the word closest in meaning) and sentence completion (the entry's example with the word blanked out). There are no antonym drills, because the ISEE has no antonym questions. Choose a question type, a theme, "not mastered yet" or all words, and 5, 10 or 20 questions. A pointer click answers at once, the keyboard selects and Enter checks (1–4 also answer), and "I don't know" reveals the answer. After each answer you see the word card (meaning, example, synonyms) and can mark the word mastered; the results page lists the words to review and can replay just the missed ones. The synonym question word and the word card have a speaker button, so you can hear the word without giving the answer away. |
| **Topic Map** | An overview of every topic, concept and linked vocabulary. |
| **Progress** | Mark concepts and vocabulary as mastered; tag each problem as "need help understanding", "need a starting point" or "have an approach"; answer history with accuracy by section; a Review collection (wrong answers are added automatically); and a JSON progress export (all levels). |

Other details: dark mode, an English/中文/bilingual switch, deep links
(`?concept=`, `?problem=`, `?term=`, `?view=`, `?level=`), and a layout that
works on phones.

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
  account in this browser only: a running timed test and essay drafts. The
  language, theme and level are per device.
- To run without sign-in (a fork, for example), empty `url` and
  `publishableKey` in `assets/cloud-config.mjs`; progress then stays in this
  browser only.

## Data and privacy

Without an account (or before the tables exist) progress is stored in the
browser's `localStorage` under `isee-` prefixed keys and never leaves the
device; clearing site data resets it. Signed-in progress is stored in the
account (row-level security limits every user to their own rows) with a copy in
the browser for offline use.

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
  explorer.mjs           Problem Explorer filters, cards, answer checking
  word-practice.mjs      vocabulary drill generator (synonym, sentence completion); DOM-free
  word-practice-view.mjs Word Practice screens (settings, questions, results)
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
supabase/isee-schema.sql one-time database setup for account sync
tests/                   unit, render, cloud-sync and content-validation tests
scripts/bump-version.mjs cache-busting helper
scripts/generate-audio.py records the pronunciation clips (reads the headwords via scripts/audio-words.mjs)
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
word). The Word Practice drills read the entries directly: the example sentence
becomes the fill-in question, and `synonyms` supply the synonym answers and
distractors. An opposite named in a note (`Opposite: careless.`, or
`Opposite: peaceful or gentle.` for two) is never asked about, since the ISEE has
no antonym questions; it is only offered now and then as a tempting wrong choice
in that word's synonym question.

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
