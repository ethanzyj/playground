// The Vocab System tab (the vocabulary methodology document): a daily plan, the five learning stages L0–L4,
// mixed-item reviews whose mistakes add follow-up steps, and a weekly report. The engine is vocab-schedule.mjs;
// this view renders its plan and sessions and passes the student's answers back to it.

import { escapeHtml, withBlanks, slugifyTerm } from "./rich-text.mjs?v=202612140700";
import { UI_TEXT } from "./ui-text.mjs?v=202612140700";
import { ABILITIES, DAY_MS } from "./vocab-method.mjs?v=202612140700";
import { ERROR_TYPES, STAGES, TEXT_CAP, abilityCounts, meetsThreshold } from "./vocab-schedule.mjs?v=202612140700";
import { findForms } from "./word-practice.mjs?v=202612140700";
import { ALL_LEVELS } from "./level-scope.mjs?v=202612140700";
import { levelPickerHtml } from "./level-picker.mjs?v=202612140700";

const LETTERS = "ABCDE";
const LEARNING = new Set(["learn", "relearn"]);
const PREVIEW_WORDS = 10;
const FLOW = { learn: STAGES, relearn: STAGES.slice(1) };

const STAGE_KEY = { L0: "vsStageL0", L1: "vsStageL1", L2: "vsStageL2", L3: "vsStageL3", L4: "vsStageL4" };
const STAGE_COPY = { L0: "vsStageL0Copy", L1: "vsStageL1Copy", L2: "vsStageL2Copy", L3: "vsStageL3Copy", L4: "vsStageL4Copy" };
const TASK_KEY = { learn: "vsTaskLearn", relearn: "vsTaskRelearn", review: "vsTaskReview", redo: "vsTaskRedo", hard: "vsTaskHard", check: "vsTaskCheck" };
const ABILITY_KEY = { C1: "vsAbilityC1", C2: "vsAbilityC2", C3: "vsAbilityC3", C4: "vsAbilityC4", C5: "vsAbilityC5", C6: "vsAbilityC6" };
const ERROR_KEY = { E1: "vsErrorE1", E2: "vsErrorE2", E3: "vsErrorE3", E4: "vsErrorE4", E5: "vsErrorE5", E6: "vsErrorE6", E7: "vsErrorE7" };
const REMEDY_KEY = { E1: "vsRemedyE1", E2: "vsRemedyE2", E3: "vsRemedyE3", E4: "vsRemedyE4", E5: "vsRemedyE5", E6: "vsRemedyE6", E7: "vsRemedyE7" };
const POLARITY_KEY = { "+": "vsPolPlus", "-": "vsPolMinus", "0": "vsPolZero" };
const POLARITY_CLASS = { "+": "plus", "-": "minus", "0": "zero" };
const POLARITY_SIGN = { "+": "+", "-": "−", "0": "0" };
const POLARITY_KEYS = { "+": "+", "=": "+", "-": "-", "−": "-", "0": "0" };
const PART_KEY = { prefix: "vsPrefix", root: "vsRoot", suffix: "vsSuffix" };
const BLOCK_KEY = { relearn: "vsBlockedRelearn", redo: "vsBlockedRedo", review: "vsBlockedReview", unsettled: "vsBlockedUnsettled" };
const VERDICT_KEY = {
  learnt: "vsVerdictLearnt",
  relearn: "vsVerdictRelearn",
  pass: "vsVerdictPass",
  "pass-errors": "vsVerdictPassErrors",
  half: "vsVerdictHalf",
  fail: "vsVerdictFail",
  redo: "vsVerdictRedo"
};
const INSTRUCTION_KEY = { T1def: "vsInstT1def", T1syn: "wpInstructionSynonym", T2: "vsInstT2", T3: "wpInstructionSentence" };
const KIND_KEY = {
  T1def: "vsKindT1def",
  T1syn: "vsKindT1syn",
  T2: "vsKindT2",
  T3: "vsKindT3",
  T4: "vsKindT4",
  T5meaning: "vsKindT5",
  T5odd: "vsKindT5",
  T6: "vsKindT6",
  T7: "vsKindT7",
  T8: "vsKindT8"
};
const REASON_KEY = { guest: "vsReasonGuest", recall: "vsReasonRecall" };

const kindOf = (item) => item.base ?? item.kind;

export function createVocabSystemView({ i18n, getLanguage, createSystem, getLevel, speakButton = () => "", deepLink, onChange = () => {} }) {
  const { plainTextPair, textPair, uiHtml, uiPair, levelPair } = i18n;
  let root = null;
  let system = null;
  let session = null;
  let feedback = null; // { entry, grade, added, response } once a question has been answered
  let pending = null; // the selected choice, or the ticked choices of a pick-two question
  let shown = { entry: null, at: 0, stale: false }; // the step on screen and when it appeared (for latency and timers)
  let shownScreen = null; // "today", "step" or "summary"
  let timer = null;
  let revealed = false;
  let draft = "";
  let notice = "";
  let resetArmed = false;
  let scrollToFeedback = false;
  const openDetails = new Set();

  const sys = () => (system ??= createSystem());
  const draw = () => render(root, true);
  const levelNow = () => session?.level ?? getLevel();
  const zhShown = () => getLanguage() !== "en";
  const current = () => (session && !session.done ? sys().step(session) : null);

  // --- Text helpers -----------------------------------------------------------------------------

  // UI text with its {name} placeholders filled in for each language. A value may be a function of the language
  // ("en" or "zh") for dates and labels that differ between the two. HTML by default, else plain text.
  function filled(key, values = {}, html = true) {
    const text = UI_TEXT[key];
    if (!text) throw new Error(`Missing UI text: ${key}`);
    const fill = (lang) => {
      const template = html ? escapeHtml(text[lang]) : text[lang];
      return template.replace(/\{(\w+)\}/g, (match, name) => {
        if (!(name in values)) return match;
        const value = String(typeof values[name] === "function" ? values[name](lang) : values[name]);
        return html ? escapeHtml(value) : value;
      });
    };
    return html ? textPair(fill("zh"), fill("en")) : plainTextPair(fill("zh"), fill("en"));
  }

  // One line of plain text ("en / zh" in both-language mode), for compact rows where stacked pairs would not fit.
  const inline = (key, values) => escapeHtml(filled(key, values, false));
  const keysHint = (key, values) => `<p class="vs-keys muted">${filled(key, values)}</p>`;
  const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);
  // A UI text as a filled() value; English starts lower-case when it continues a sentence.
  const phrase = (key, midSentence = false) => (lang) => (midSentence && lang === "en" ? lowerFirst(UI_TEXT[key].en) : UI_TEXT[key][lang]);
  const percent = (share) => (share === null || share === undefined ? "—" : `${Math.round(share * 100)}%`);

  // A timestamp or a "YYYY-MM-DD" day key, as a filled() value.
  function when(value, withTime = false) {
    const date = typeof value === "string" ? new Date(`${value}T12:00:00`) : new Date(value);
    const options = withTime ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" };
    return (lang) => date.toLocaleString(lang === "zh" ? "zh-CN" : "en-US", options);
  }

  // Due times less than a day away also show the hour (the first review comes four hours after learning).
  const dueText = (time) => when(time, time - Date.now() < DAY_MS);
  const dateRange = (from, to) => escapeHtml(plainTextPair(`${when(from)("zh")}–${when(to)("zh")}`, `${when(from)("en")} – ${when(to)("en")}`));

  const recordOf = (id) => sys().record(id, levelNow()) ?? { id, en: String(id), def: "", zh: "", pol: "0", pos: "" };
  const termHref = (en) => escapeHtml(deepLink("term", slugifyTerm(en)));
  const glossaryLink = (id) => {
    const record = recordOf(id);
    return `<a href="${termHref(record.en)}" target="_blank" rel="noopener" lang="en">${escapeHtml(record.en)}</a>`;
  };

  // `text` with the first occurrence of `part` (a word-part spelling) highlighted.
  function highlight(text, part) {
    const at = part ? text.toLowerCase().indexOf(part.toLowerCase()) : -1;
    if (at < 0) return escapeHtml(text);
    return `${escapeHtml(text.slice(0, at))}<mark>${escapeHtml(text.slice(at, at + part.length))}</mark>${escapeHtml(text.slice(at + part.length))}`;
  }

  const polarityChip = (pol) =>
    POLARITY_KEY[pol] ? `<span class="vs-pol ${POLARITY_CLASS[pol]}"><span class="vs-pol-sign" aria-hidden="true">${POLARITY_SIGN[pol]}</span>${uiPair(POLARITY_KEY[pol])}</span>` : "";

  // The headword with its speaker button and part of speech.
  function wordHtml(record, part = "") {
    const pos = record.pos ? ` <span class="pos-chip">${escapeHtml(record.pos)}</span>` : "";
    return `<span lang="en">${highlight(record.en, part)}</span> ${speakButton(record.en)}${pos}`;
  }

  function wordsPreview(words = []) {
    if (!words.length) return "";
    const chips = words.slice(0, PREVIEW_WORDS).map((word) => `<span class="synonym-chip" lang="en">${escapeHtml(word)}</span>`).join("");
    const more = words.length > PREVIEW_WORDS ? `<span class="vs-more">${inline("vsMoreWords", { n: words.length - PREVIEW_WORDS })}</span>` : "";
    return `<p class="vs-words">${chips}${more}</p>`;
  }

  // --- Today ------------------------------------------------------------------------------------

  function setMeta(brief, withBox = true) {
    const meta = [inline("vsWordCount", { n: brief.size })];
    if (withBox) meta.push(inline("vsBoxN", { n: brief.box }));
    meta.push(inline("vsTierN", { n: brief.tier }));
    return meta;
  }

  function learnTask(learn) {
    if (!learn) return { task: "learn", title: "vsTaskLearn", copy: "vsLearnNone", disabled: true };
    const { preview } = learn;
    const meta = [inline("vsWordCount", { n: preview.count }), inline("vsTierN", { n: preview.tier })];
    if (preview.guests) meta.push(inline("vsGuests", { n: preview.guests }));
    if (preview.borrowed) meta.push(inline("vsBorrowed", { n: preview.borrowed }));
    const relearn = learn.kind === "relearn";
    // Always "learn": the engine resumes a relearn run left halfway through the set's saved progress, whereas
    // start("relearn") would begin it again at L1.
    const task = {
      task: "learn",
      setId: learn.setId,
      title: learn.resume ? "vsTaskResume" : relearn ? "vsTaskRelearn" : "vsTaskLearn",
      action: learn.resume ? "vsContinue" : "vsStart",
      meta,
      copy: relearn ? "vsRelearnCopy" : "vsLearnCopy",
      words: preview.words
    };
    if (learn.resume) task.note = filled("vsResumeAt", { stage: (lang) => UI_TEXT[STAGE_KEY[learn.stage]]?.[lang] ?? learn.stage });
    if (learn.blocked) Object.assign(task, { disabled: true, note: filled(BLOCK_KEY[learn.blocked.reason], { n: learn.blocked.count }) });
    return task;
  }

  function checkTask(check, totals) {
    const meta = [inline("vsCheckReady", { n: check.ready })];
    if (check.done) meta.push(inline("vsCheckDone", { n: check.done }));
    const task = { task: "check", title: "vsTaskCheck", meta, copy: "vsCheckCopy" };
    if (!check.ready) Object.assign(task, { disabled: true, note: uiPair(totals.studied ? "vsCheckWait" : "vsCheckEmpty") });
    return task;
  }

  function taskHtml(task, primary) {
    const meta = task.meta?.length ? `<p class="vs-task-meta">${task.meta.join(" · ")}</p>` : "";
    const note = task.note ? `<p class="vs-task-note">${task.note}</p>` : "";
    return `<li class="vs-task${task.disabled ? " is-blocked" : ""}">
      <div class="vs-task-body">
        <h3>${uiPair(task.title)}</h3>
        ${meta}
        <p class="muted">${uiPair(task.copy)}</p>
        ${note}
        ${wordsPreview(task.words)}
      </div>
      <button class="${primary ? "check-answer" : "mastery"}" type="button" data-vs-start="${task.task}" data-vs-set="${escapeHtml(task.setId ?? "")}"${task.disabled ? " disabled" : ""}${primary ? " data-vs-autofocus" : ""}>${uiPair(task.action ?? "vsStart")}</button>
    </li>`;
  }

  function examNoteHtml(today, valid = true) {
    if (!valid) return uiPair("vsExamInvalid");
    if (!today.examDate || today.examDays === null) return uiPair("vsExamHint");
    if (today.examDays > 0) return filled("vsExamDays", { n: today.examDays });
    return uiPair(today.examDays === 0 ? "vsExamToday" : "vsExamPassed");
  }

  // The plan, sets and review boxes are kept per level, so "All Levels" asks which one to study.
  function levelChoiceHtml() {
    return `
      <div class="section-heading">
        <div>
          <p class="eyebrow">${uiPair("vsEyebrow")}</p>
          <h2 data-vs-focus tabindex="-1">${uiPair("vocabSystem")}</h2>
        </div>
      </div>
      <p class="muted vs-intro">${uiPair("vsIntro")}</p>
      ${levelPickerHtml(i18n, "pickLevelVocab")}`;
  }

  function todayHtml() {
    const level = getLevel();
    if (level === ALL_LEVELS) return levelChoiceHtml();
    const today = sys().today(level);
    const { tasks, totals } = today;
    const list = [
      ...tasks.redo.map((brief) => ({
        task: brief.redo.kind,
        setId: brief.id,
        title: TASK_KEY[brief.redo.kind],
        meta: setMeta(brief, brief.redo.kind !== "relearn"),
        copy: brief.redo.kind === "relearn" ? "vsRelearnCopy" : "vsRedoCopy",
        words: brief.words
      })),
      ...tasks.review.map((brief) => ({ task: "review", setId: brief.id, title: "vsTaskReview", meta: setMeta(brief), copy: "vsReviewCopy", words: brief.words })),
      learnTask(tasks.learn),
      checkTask(tasks.check, totals),
      { task: "hard", title: "vsTaskHard", meta: [inline("vsHardCount", { n: tasks.hard.count })], copy: "vsHardCopy", words: tasks.hard.words, disabled: !tasks.hard.count }
    ];
    const primary = list.findIndex((task) => !task.disabled);
    let status = "";
    if (!totals.bank) status = `<p class="vs-status">${uiPair("vsNoWords")}</p>`;
    else if (primary < 0) {
      status = `<p class="vs-status">${uiPair("vsAllDone")}</p>${today.nextDueAt ? `<p class="vs-status">${filled("vsNextDue", { date: dueText(today.nextDueAt) })}</p>` : ""}`;
    }
    const waiting = today.waiting.length
      ? `<section class="vs-waiting">
          <h3>${uiPair("vsWaitingHeading")}</h3>
          <p class="muted">${uiPair("vsWaitingCopy")}</p>
          <ul>${today.waiting.map((brief) => `<li>${wordsPreview(brief.words)}<span class="muted">${inline("vsOpensOn", { date: when(brief.redo.on) })}</span></li>`).join("")}</ul>
        </section>`
      : "";
    return `
      <div class="section-heading">
        <div>
          <p class="eyebrow">${uiPair("vsEyebrow")}</p>
          <h2 data-vs-focus tabindex="-1">${uiPair("vocabSystem")}</h2>
          <p class="result-count">${inline("vsTotals", { studied: totals.studied, bank: totals.bank, mastered: totals.mastered })}</p>
        </div>
      </div>
      <p class="muted vs-intro">${uiPair("vsIntro")}</p>
      ${notice ? `<p class="vs-notice" role="status">${uiPair(notice)}</p>` : ""}
      <div class="vs-exam">
        <label for="vsExamDate">${uiPair("vsExamDate")}</label>
        <input id="vsExamDate" type="date" data-vs-exam value="${escapeHtml(today.examDate ?? "")}">
        <span class="muted" data-vs-exam-note>${examNoteHtml(today)}</span>
      </div>
      ${status}
      <ol class="vs-tasks">${list.map((task, index) => taskHtml(task, index === primary)).join("")}</ol>
      ${waiting}
      ${reportHtml(level)}
      ${howHtml()}
      <p class="vs-reset"><button class="text-button" type="button" data-vs-reset>${uiPair(resetArmed ? "vsResetConfirm" : "vsReset")}</button></p>`;
  }

  // --- The weekly report (section 8) and how the system works ------------------------------------

  const openAttr = (name) => (openDetails.has(name) ? " open" : "");
  const checkMark = (ok) => `<span class="vs-mark ${ok ? "is-ok" : "is-no"}" role="img" aria-label="${uiHtml(ok ? "vsReached" : "vsNotReached")}">${ok ? "✓" : "✗"}</span>`;
  const bar = (share) => (share === null || share === undefined ? "" : `<span class="vs-bar" aria-hidden="true"><span style="width: ${Math.round(share * 100)}%"></span></span>`);
  const headRow = (...keys) => `<thead><tr>${keys.map((key) => `<th scope="col">${uiPair(key)}</th>`).join("")}</tr></thead>`;
  const table = (head, rows) => `<div class="vs-table-wrap"><table class="vs-table">${head}<tbody>${rows}</tbody></table></div>`;

  function reportHtml(level) {
    const report = sys().report(level);
    const { thresholds } = sys().config;
    const stat = (heading, value, copy) => `<div class="vs-stat"><h4>${uiPair(heading)}</h4><p class="vs-stat-value">${value}</p><p class="muted">${copy}</p></div>`;
    const abilityRows = ABILITIES.map((ability) => {
      const { answered, accuracy } = report.abilities[ability];
      return `<tr><th scope="row">${uiPair(ABILITY_KEY[ability])}</th><td>${percent(accuracy)}${bar(accuracy)}</td><td>${answered}</td><td>${percent(thresholds[ability])}</td></tr>`;
    }).join("");
    const errorTotal = ERROR_TYPES.reduce((sum, type) => sum + report.errors[type], 0);
    const errorRows = ERROR_TYPES.map((type) => `<tr><th scope="row">${uiPair(ERROR_KEY[type])}</th><td>${report.errors[type]}</td><td>${percent(errorTotal ? report.errors[type] / errorTotal : null)}</td></tr>`).join("");
    const probeRows = report.probes.map((probe) => `<tr><th scope="row">${dateRange(probe.from, probe.to)}</th><td>${percent(probe.accuracy)}${bar(probe.accuracy)}</td><td>${probe.answered}</td></tr>`).join("");
    const levelRows = report.levels.map((entry) => `<tr${entry.level === level ? ' class="is-current"' : ""}><th scope="row">${levelPair(entry.level)}</th><td>${entry.known} / ${entry.words}</td><td>${percent(entry.share)}${bar(entry.share)}</td></tr>`).join("");
    const { boxes } = report;
    const boxCounts = [
      [inline("vsSetsLearning"), boxes.learning],
      [inline("vsSetsRelearn"), boxes.relearn],
      ...boxes.byBox.map((count, box) => [inline("vsBoxN", { n: box }), count]),
      [inline("vsSetsMastered"), boxes.mastered]
    ].map(([label, count]) => `<li><span>${label}</span><span class="vs-count">${count}</span></li>`).join("");
    const speed = report.speed.answered
      ? filled("vsSpeedCopy", { n: report.speed.answered, accuracy: percent(report.speed.accuracy), fast: percent(report.speed.fast) })
      : uiPair("vsSpeedNone");
    return `<details class="vs-details" data-vs-details="report"${openAttr("report")}>
      <summary>${uiPair("vsReport")}</summary>
      <div class="vs-details-body">
        <p class="muted">${filled("vsReportAnswered", { n: report.answered })}</p>
        <div class="vs-stats">
          ${stat("vsCoverage", percent(report.coverage.share), filled("vsCoverageCopy", { words: report.coverage.words, of: report.coverage.of }))}
          ${stat("vsRetention", percent(report.retention.share), filled("vsRetentionCopy", { words: report.retention.words, of: report.retention.of }))}
          ${stat("vsPredicted", report.predicted ? levelPair(report.predicted) : "—", uiPair(report.predicted ? "vsPredictedCopy" : "vsPredictedNone"))}
        </div>
        <h4>${uiPair("vsAbilitiesWeek")}</h4>
        ${table(headRow("vsSkill", "vsAccuracy", "vsAnswered", "vsTarget"), abilityRows)}
        <h4>${uiPair("vsErrorsWeek")}</h4>
        ${table(headRow("vsMistake", "vsCount", "vsShare"), errorRows)}
        <h4>${uiPair("vsProbes")}</h4>
        <p class="muted">${uiPair("vsProbesCopy")}</p>
        ${table(headRow("vsWeek", "vsAccuracy", "vsAnswered"), probeRows)}
        <h4>${uiPair("vsSpeed")}</h4>
        <p class="muted">${speed}</p>
        <h4>${uiPair("vsLevelsHeading")}</h4>
        ${table(headRow("vsLevel", "vsKnownWords", "vsShare"), levelRows)}
        <h4>${uiPair("vsSetsHeading")}</h4>
        <ul class="vs-box-counts">${boxCounts}</ul>
      </div>
    </details>`;
  }

  function howHtml() {
    const { srs, thresholds, gate } = sys().config;
    const stages = STAGES.map((stage) => `<li><strong>${uiPair(STAGE_KEY[stage])}</strong>${uiPair(STAGE_COPY[stage])}</li>`).join("");
    const boxRows = srs.intervalsDays.map((days, box) => {
      const after = days < 1 ? filled("vsAfterHours", { n: Math.round(days * 24) }) : days === 1 ? uiPair("vsAfterDay") : filled("vsAfterDays", { n: days });
      return `<tr><th scope="row">${inline("vsBoxN", { n: box })}</th><td>${after}</td></tr>`;
    }).join("");
    const abilityRows = ABILITIES.map((ability) => `<tr><th scope="row">${uiPair(ABILITY_KEY[ability])}</th><td>${percent(thresholds[ability])}</td><td>${gate.includes(ability) ? checkMark(true) : ""}</td></tr>`).join("");
    const errorRows = ERROR_TYPES.map((type) => `<tr><th scope="row">${uiPair(ERROR_KEY[type])}</th><td>${uiPair(REMEDY_KEY[type])}</td></tr>`).join("");
    return `<details class="vs-details" data-vs-details="how"${openAttr("how")}>
      <summary>${uiPair("vsHow")}</summary>
      <div class="vs-details-body">
        <p>${uiPair("vsHowDaily")}</p>
        <p>${uiPair("vsHowSets")}</p>
        <h4>${uiPair("vsStagesHeading")}</h4>
        <ol class="vs-how-stages">${stages}</ol>
        <h4>${uiPair("vsBoxesHeading")}</h4>
        ${table(headRow("vsBox", "vsNextReview"), boxRows)}
        <p class="muted">${uiPair("vsRulesCopy")}</p>
        <h4>${uiPair("vsSkillsHeading")}</h4>
        ${table(headRow("vsSkill", "vsTarget", "vsGate"), abilityRows)}
        <p class="muted">${uiPair("vsGateCopy")}</p>
        <h4>${uiPair("vsMistakesHeading")}</h4>
        ${table(headRow("vsMistake", "vsRemedy"), errorRows)}
      </div>
    </details>`;
  }

  // --- The word card (L1, and the follow-ups of section 7) ---------------------------------------

  function exampleHtml(text, en) {
    let html = "";
    let cursor = 0;
    for (const hit of findForms(text, en)) {
      html += `${escapeHtml(text.slice(cursor, hit.start))}<mark class="word-practice-hit">${escapeHtml(hit.text)}</mark>`;
      cursor = hit.end;
    }
    return html + escapeHtml(text.slice(cursor));
  }

  const zhGloss = (text) => (zhShown() && text ? ` <span class="vs-zh" lang="zh">${escapeHtml(text)}</span>` : "");

  // `focus`: the mistake (E2–E5) whose part of the card is highlighted.
  function cardHtml(id, focus = "") {
    const card = sys().card(id, levelNow());
    const record = card ?? recordOf(id);
    const row = (key, body, part = "") => (body ? `<div class="vs-fact${part && part === focus ? " is-focus" : ""}"><dt>${uiPair(key)}</dt><dd>${body}</dd></div>` : "");
    const chips = (words) => words.map((word) => `<span class="synonym-chip" lang="en">${escapeHtml(word)}</span>`).join("");
    const mates = (card?.mates ?? []).map((mate) => `<span class="synonym-chip" lang="en" title="${escapeHtml(mate.def)}">${escapeHtml(mate.en)}</span>`).join("");
    const confusables = (card?.confusables ?? [])
      .map((other) => `<li><strong lang="en">${escapeHtml(other.en)}</strong> ${polarityChip(other.pol)} <span lang="en">${escapeHtml(other.def)}</span></li>`).join("");
    const parts = (card?.parts ?? []).map((part) => `<li>
        <mark>${escapeHtml(part.spelling)}</mark>
        <span class="pos-chip">${inline(PART_KEY[part.type] ?? "vsRoot")}</span>
        <span lang="en">${escapeHtml(part.en)}</span>${zhGloss(part.zh)}
        ${part.kin.length ? `<span class="muted vs-kin">${inline("vsAlsoIn", { words: part.kin.join(", ") })}</span>` : ""}
      </li>`).join("");
    const example = card?.example
      ? `<em lang="en">${exampleHtml(card.example, record.en)}</em>${zhShown() && card.exampleZh ? `<span class="vs-zh vs-example-zh" lang="zh">${escapeHtml(card.exampleZh)}</span>` : ""}`
      : "";
    return `<div class="vs-card">
      <p class="problem-stem stem-word">${wordHtml(record)}</p>
      <dl class="vs-facts">
        ${row("vsDefinition", record.def ? `<span lang="en">${escapeHtml(record.def)}</span>${zhGloss(record.zh)}` : "", "E1")}
        ${row("vsConnotation", polarityChip(record.pol), "E2")}
        ${row("synonymsLabel", chips(card?.syns ?? []), "E3")}
        ${row("vsGroupMates", mates, "E3")}
        ${row("vsConfusables", confusables ? `<ul class="vs-confusables">${confusables}</ul>` : "", "E4")}
        ${row("vsWordParts", parts ? `<ul class="vs-parts">${parts}</ul>` : "", "E5")}
        ${row("vsExample", example, "E1")}
      </dl>
    </div>`;
  }

  // --- The steps of a session ----------------------------------------------------------------------

  function progressHtml(entry) {
    const stage = FLOW[session.kind] ? ` · ${inline(STAGE_KEY[session.stage])}` : "";
    const done = session.index + (entry?.answered ? 1 : 0);
    return `<div class="word-practice-progress vs-progress">
      <span><strong>${inline(TASK_KEY[session.kind])}</strong>${stage} · ${session.index + 1} / ${session.queue.length}</span>
      <progress value="${done}" max="${session.queue.length}" aria-label="${uiHtml("vsProgress")}"></progress>
      <button type="button" class="text-button" data-vs-leave>${uiHtml("vsLeave")}</button>
    </div>`;
  }

  function stagesHtml() {
    const flow = FLOW[session.kind];
    if (!flow) return "";
    const at = flow.indexOf(session.stage);
    const items = flow.map((stage, index) => {
      const state = index < at ? ' class="is-done"' : index === at ? ' class="is-current" aria-current="step"' : "";
      return `<li${state}>${inline(STAGE_KEY[stage])}</li>`;
    });
    return `<ol class="vs-stages" aria-label="${uiHtml("vsStagesHeading")}">${items.join("")}</ol>`;
  }

  function knownHtml(entry) {
    return `<p class="eyebrow">${inline(STAGE_KEY.L0)}</p>
      <p class="problem-instruction">${uiPair("vsKnownQuestion")}</p>
      <p class="problem-stem stem-word">${wordHtml(recordOf(entry.word))}</p>
      <div class="answer-actions">
        <button type="button" class="check-answer" data-vs-known="yes">${uiPair("vsKnownYes")}</button>
        <button type="button" class="mastery" data-vs-known="no">${uiPair("vsKnownNo")}</button>
      </div>
      ${keysHint("vsKeysKnown")}`;
  }

  function reasonHtml(entry) {
    if (REASON_KEY[entry.reason]) return uiPair(REASON_KEY[entry.reason]);
    if (ERROR_KEY[entry.reason]) return filled("vsBecause", { error: phrase(ERROR_KEY[entry.reason], true), remedy: phrase(REMEDY_KEY[entry.reason], true) });
    return "";
  }

  function cardStepHtml(entry) {
    const reason = reasonHtml(entry);
    const tag = entry.followUp ? inline("vsFollowUpTag") : entry.guest ? inline("vsGuestTag") : inline(STAGE_KEY.L1);
    return `<p class="eyebrow">${tag}</p>
      ${reason ? `<p class="vs-reason">${reason}</p>` : ""}
      ${cardHtml(entry.word, entry.reason)}
      <div class="answer-actions">
        <button type="button" class="check-answer" data-vs-continue data-vs-autofocus>${uiPair("vsContinue")}</button>
        <a class="text-button" href="${termHref(recordOf(entry.word).en)}" target="_blank" rel="noopener">${uiHtml("openInGlossary")}</a>
      </div>
      ${keysHint("vsKeysCard")}`;
  }

  function recallHtml(entry) {
    const record = recordOf(entry.word);
    const card = sys().card(entry.word, levelNow());
    const chips = (card?.syns ?? []).map((word) => `<span class="synonym-chip" lang="en">${escapeHtml(word)}</span>`).join("");
    const answer = revealed
      ? `<div class="vs-reveal">
          <p><span lang="en">${escapeHtml(record.def)}</span>${zhGloss(record.zh)}</p>
          ${chips ? `<p class="glossary-synonyms"><span class="glossary-action-label">${uiHtml("synonymsLabel")}</span> ${chips}</p>` : ""}
        </div>
        <p class="problem-instruction">${uiPair("vsRecallJudge")}</p>
        <div class="answer-actions">
          <button type="button" class="check-answer" data-vs-recalled="yes">${uiPair("vsRecallYes")}</button>
          <button type="button" class="mastery" data-vs-recalled="no">${uiPair("vsRecallNo")}</button>
        </div>
        ${keysHint("vsKeysRecall")}`
      : `<div class="answer-actions"><button type="button" class="check-answer" data-vs-reveal data-vs-autofocus>${uiPair("vsReveal")}</button></div>
        ${keysHint("vsKeysReveal")}`;
    return `<p class="eyebrow">${inline(STAGE_KEY.L2)}</p>
      <p class="problem-instruction">${uiPair(entry.loop ? "vsRecallAgain" : "vsRecallQuestion")}</p>
      <p class="problem-stem stem-word">${wordHtml(record)}</p>
      ${answer}`;
  }

  // --- Questions (section 5) ----------------------------------------------------------------------

  // The word part a T5 item is about: { key, type, en, zh, spelling, kin }.
  const rootPart = (item) => sys().card(item.word, levelNow())?.parts.find((part) => part.key === item.root) ?? null;

  // The answer to show for a step: the one just given, or (once the view has been rebuilt) the grade the engine kept.
  function resultFor(entry) {
    if (feedback?.entry === entry) return feedback;
    return entry.answered ? { entry, grade: entry.grade ?? {}, added: 0, response: null } : null;
  }

  const ready = () => (Array.isArray(pending) ? pending.length === 2 : pending !== null);

  function instructionHtml(item) {
    const kind = kindOf(item);
    if (kind === "T4") return uiPair("vsInstT4");
    if (kind === "T5meaning") return filled("vsInstT5meaning", { part: item.spelling });
    if (kind === "T5odd") {
      const part = rootPart(item);
      return filled("vsInstT5odd", { meaning: (lang) => (lang === "zh" && part?.zh ? part.zh : part?.en ?? item.root) });
    }
    if (kind === "T6") return uiPair(item.variant === "definition" ? "vsInstT6Definition" : "vsInstT6Sentence");
    if (kind === "T8") return uiPair(item.prompt === "sentence" ? "vsInstT8Sentence" : "vsInstT8Synonym");
    return uiPair(INSTRUCTION_KEY[kind]);
  }

  function stemHtml(item) {
    const kind = kindOf(item);
    if (kind === "T2" || kind === "T5odd") return "";
    if (kind === "T3") {
      const answer = item.choices[item.answer]?.text ?? "";
      const hint = item.surface && item.surface.toLowerCase() !== answer.toLowerCase() ? `<p class="muted word-practice-hint">${uiHtml("wpEndingHint")}</p>` : "";
      return `<p class="problem-stem" lang="en">${withBlanks(escapeHtml(item.stem))}</p>${hint}`;
    }
    if (kind === "T6") {
      const line = (text) => (item.variant === "sentence" ? withBlanks(escapeHtml(text)) : escapeHtml(text));
      return `<ol class="vs-sentences">${item.sentences.map((text) => `<li lang="en">${line(text)}</li>`).join("")}</ol>`;
    }
    return `<p class="problem-stem stem-word">${wordHtml(recordOf(item.word), kind === "T5meaning" ? item.spelling : "")}</p>`;
  }

  // Shown once answered, so it cannot give the answer away: whose definition each option of a meaning question
  // is, and the Chinese gloss of each option.
  function choiceNote(item, option) {
    const kind = kindOf(item);
    const record = option.word ? recordOf(option.word) : null;
    const notes = [];
    if (kind === "T1def" && record) notes.push(`<span lang="en">${escapeHtml(record.en)}</span>`);
    const zh = kind === "T5meaning" ? option.zh : record?.zh;
    if (zhShown() && zh) notes.push(`<span lang="zh">${escapeHtml(zh)}</span>`);
    return notes.length ? `<small class="choice-zh">${notes.join(" · ")}</small>` : "";
  }

  function choiceText(item, option, locked) {
    const kind = kindOf(item);
    if (kind === "T4") return `<span class="choice-text">${polarityChip(option.pol)}</span>`;
    const text = kind === "T5odd" && locked ? highlight(option.text, option.spelling) : escapeHtml(option.text);
    return `<span class="choice-text"><span lang="en">${text}</span>${locked ? choiceNote(item, option) : ""}</span>`;
  }

  function choicesHtml(entry, result) {
    const { item } = entry;
    const kind = kindOf(item);
    const multi = kind === "T2";
    const locked = Boolean(result);
    const given = result?.response?.choice;
    let picked;
    if (locked) picked = Array.isArray(given) ? (kind === "T6" ? given.slice(0, 1) : given) : Number.isInteger(given) ? [given] : [];
    else picked = Array.isArray(pending) ? pending : pending === null ? [] : [pending];
    // T6: the choice that belongs in the first sentence (the other one goes in the second).
    const right = multi ? item.answers : kind === "T6" ? [item.answers[0]] : [item.answer];
    const labels = item.choices.map((option, index) => {
      const isPicked = picked.includes(index);
      const isRight = locked && right.includes(index);
      const isWrong = locked && isPicked && !isRight;
      const classes = ["choice", isPicked ? "is-selected" : "", isRight ? "is-correct" : "", isWrong ? "is-wrong" : ""].filter(Boolean).join(" ");
      const mark = isRight || isWrong ? `<span class="choice-mark" role="img" aria-label="${uiHtml(isRight ? "correct" : "incorrect")}">${isRight ? "✓" : "✗"}</span>` : "";
      return `<label class="${classes}">
          <input type="${multi ? "checkbox" : "radio"}" name="vs-choice-${session.index}" value="${index}" data-vs-choice="${index}"${isPicked ? " checked" : ""}${locked ? " disabled" : ""}>
          <span class="choice-letter" aria-hidden="true">${LETTERS[index]}</span>
          ${choiceText(item, option, locked)}
          ${mark}
        </label>`;
    }).join("");
    return `<fieldset class="problem-choices${kind === "T4" ? " vs-polarity-choices" : ""}" data-mode="${locked ? "locked" : "open"}">
        <legend class="visually-hidden">${uiHtml(multi ? "vsPickTwoLegend" : "chooseOne")}</legend>
        ${labels}
      </fieldset>`;
  }

  // A bar that empties over the time limit; a redraw (a language switch) carries on where it was.
  function timerHtml(entry) {
    const limit = entry.item.timeLimitMs;
    if (!limit || entry.answered) return "";
    const elapsed = shown.entry === entry ? Math.min(limit, Date.now() - shown.at) : 0;
    return `<div class="vs-timer" role="timer" aria-label="${inline("vsTimeLimit", { n: Math.round(limit / 1000) })}"><span style="animation-duration: ${limit}ms; animation-delay: -${elapsed}ms"></span></div>`;
  }

  function checkHtml(item) {
    const kind = kindOf(item);
    const count = item.choices.length;
    const keys = kind === "T4" ? keysHint("vsKeysPolarity") : keysHint(kind === "T2" ? "vsKeysPickTwo" : "vsKeysItem", { n: count, last: LETTERS[count - 1] });
    return `<div class="answer-actions">
        <button type="button" class="check-answer" data-vs-check${ready() ? "" : " disabled"}>${uiHtml("wpCheck")}</button>
      </div>
      ${keys}`;
  }

  function answerText(item) {
    const kind = kindOf(item);
    const text = (index) => `<span lang="en">${escapeHtml(item.choices[index]?.text ?? "")}</span>`;
    if (kind === "T4") return polarityChip(item.choices[item.answer].pol);
    if (kind === "T2") return item.answers.map(text).join(" + ");
    if (kind === "T6") return item.answers.map((index, slot) => `${slot + 1} → ${text(index)}`).join(", ");
    return text(item.answer);
  }

  // The button after an answer says where it leads: the next question, the next stage, or the results.
  function nextLabel() {
    if (session.index + 1 < session.queue.length) return uiHtml("wpNext");
    const flow = FLOW[session.kind];
    const following = flow?.[flow.indexOf(session.stage) + 1];
    return following ? inline("vsNextStage", { stage: phrase(STAGE_KEY[following]) }) : uiHtml("wpSeeResults");
  }

  function feedbackHtml(entry, result) {
    const { item } = entry;
    const { grade } = result;
    const ok = grade.correct === true;
    const title = grade.error === "E7" ? "vsTimesUp" : ok ? "wpCorrect" : "wpIncorrect";
    const notes = [];
    if (grade.error) notes.push(filled("vsErrorType", { error: phrase(ERROR_KEY[grade.error]) }));
    if (grade.reversal) notes.push(uiPair("vsReversal"));
    if (grade.error && result.added > 0) notes.push(filled("vsFollowUpAdded", { remedy: phrase(REMEDY_KEY[grade.error], true) }));
    else if (grade.error === "E6" || grade.error === "E7") notes.push(uiPair(REMEDY_KEY[grade.error]));
    const glosses = item.words.map((id) => {
      const record = recordOf(id);
      return `<li>${glossaryLink(id)} ${speakButton(record.en)} ${polarityChip(record.pol)} <span lang="en">${escapeHtml(record.def)}</span>${zhGloss(record.zh)}</li>`;
    }).join("");
    return `<div class="answer-feedback ${ok ? "is-correct" : "is-incorrect"}" role="status" aria-live="polite">
        <p class="answer-result"><strong>${uiHtml(title)}</strong>
          ${ok ? "" : `${uiHtml("wpAnswerIs")} <strong>${answerText(item)}</strong>`}</p>
        ${notes.map((note) => `<p class="vs-feedback-note">${note}</p>`).join("")}
        <ul class="vs-glosses">${glosses}</ul>
        <div class="answer-actions">
          <button type="button" class="check-answer" data-vs-next data-vs-autofocus>${nextLabel()}</button>
        </div>
        ${keysHint("vsKeysNext")}
      </div>`;
  }

  // T8: the student writes a synonym or a sentence. Nothing is graded; the text is kept with the answer log.
  function writeHtml() {
    return `<label class="visually-hidden" for="vsWrite">${uiHtml("vsWriteLabel")}</label>
      <textarea id="vsWrite" class="vs-write" data-vs-text maxlength="${TEXT_CAP}" rows="3" lang="en" autocomplete="off" data-vs-autofocus>${escapeHtml(draft)}</textarea>
      <p class="muted">${uiPair("vsWriteCopy")}</p>
      <div class="answer-actions">
        <button type="button" class="check-answer" data-vs-save${draft.trim() ? "" : " disabled"}>${uiHtml("vsSave")}</button>
        <button type="button" class="text-button" data-vs-skip-write>${uiHtml("vsSkip")}</button>
      </div>
      ${keysHint("vsKeysWrite")}`;
  }

  function itemHtml(entry) {
    const { item } = entry;
    const result = resultFor(entry);
    const tags = [inline(KIND_KEY[item.kind])];
    if (item.base) tags.push(inline(KIND_KEY[item.base]));
    if (item.timeLimitMs) tags.push(inline("vsSeconds", { n: Math.round(item.timeLimitMs / 1000) }));
    if (entry.followUp) tags.push(inline("vsFollowUpTag"));
    else if (entry.guest) tags.push(inline("vsGuestTag"));
    const body = kindOf(item) === "T8" ? writeHtml() : `${choicesHtml(entry, result)}${result ? feedbackHtml(entry, result) : checkHtml(item)}`;
    return `<p class="eyebrow">${tags.join(" · ")}</p>
      <div class="problem-statement">
        <p class="problem-instruction">${instructionHtml(item)}</p>
        ${stemHtml(item)}
      </div>
      ${timerHtml(entry)}
      ${body}`;
  }

  const STEP_HTML = { known: knownHtml, card: cardStepHtml, recall: recallHtml, item: itemHtml };

  function stepHtml() {
    const entry = current();
    if (!entry) return "";
    const grade = entry.type === "item" ? resultFor(entry)?.grade : null;
    const tone = grade?.correct === true ? " answered-correct" : grade?.correct === false ? " answered-incorrect" : "";
    return `${progressHtml(entry)}
      ${stagesHtml()}
      <article class="problem-card vs-step${tone}" data-vs-focus tabindex="-1">${STEP_HTML[entry.type]?.(entry) ?? ""}</article>`;
  }

  // --- The end of a round ---------------------------------------------------------------------------

  const TONE = { learnt: "is-good", pass: "is-good", "pass-errors": "is-good", redo: "is-good", half: "is-mixed", relearn: "is-bad", fail: "is-bad" };

  // What the round did to the set (section 6.2): its box and when it comes back, or the day of its relearn or redo.
  function verdictHtml(summary) {
    const { verdict } = summary;
    if (summary.mastered && verdict === "pass") return uiPair("vsVerdictMastered");
    if (!VERDICT_KEY[verdict]) return uiPair("vsVerdictPractice");
    const date = summary.redo ? when(summary.redo.on) : summary.dueAt ? dueText(summary.dueAt) : () => "—";
    return filled(VERDICT_KEY[verdict], { box: summary.boxAfter ?? 0, date, target: percent(sys().config.thresholds.C4) });
  }

  function summaryHtml() {
    const { summary, results } = session;
    const { config } = sys();
    const own = results.filter((result) => result.counted && !result.guest && !result.followUp);
    const counts = abilityCounts(own);
    // A review is judged as judgeSet does (one slip allowed in a small sample); the other rounds by the share.
    const met = (ability, score) => (summary.kind === "review" ? meetsThreshold(counts[ability], config.thresholds[ability], config) : score >= config.thresholds[ability]);
    const rows = ABILITIES.filter((ability) => summary.scores[ability] !== null && summary.scores[ability] !== undefined)
      .map((ability) => {
        const score = summary.scores[ability];
        return `<tr><th scope="row">${uiPair(ABILITY_KEY[ability])}</th><td>${percent(score)}${bar(score)}</td><td>${percent(config.thresholds[ability])}</td><td>${checkMark(met(ability, score))}</td></tr>`;
      })
      .join("");
    const stats = [];
    if (summary.answered) stats.push(filled("vsScore", { correct: summary.correct, answered: summary.answered }));
    if (summary.written) stats.push(filled("vsWrittenCount", { n: summary.written }));
    if (summary.recall !== null) stats.push(filled("vsRecallShare", { share: percent(summary.recall) }));
    const reversal = summary.verdict === "fail" && own.some((result) => result.reversal);
    const errors = ERROR_TYPES.filter((type) => summary.errors[type])
      .map((type) => `<li>${uiPair(ERROR_KEY[type])} <span class="vs-count">×${summary.errors[type]}</span></li>`)
      .join("");
    const missed = [...new Set(results.filter((result) => result.correct === false && !result.followUp).flatMap((result) => result.words))];
    return `<section class="vs-summary" data-vs-focus tabindex="-1">
      <p class="eyebrow">${inline("vsRoundDone")}</p>
      <h2>${uiPair(TASK_KEY[summary.kind])}</h2>
      <p class="vs-verdict ${TONE[summary.verdict] ?? ""}">${verdictHtml(summary)}</p>
      ${stats.map((line) => `<p class="vs-summary-stat">${line}</p>`).join("")}
      ${reversal ? `<p class="vs-feedback-note">${uiPair("vsReversalFail")}</p>` : ""}
      ${rows ? `<h3>${uiPair("vsSkillsHeading")}</h3>${table(headRow("vsSkill", "vsAccuracy", "vsTarget", "vsMet"), rows)}` : ""}
      ${rows && LEARNING.has(summary.kind) ? `<p class="muted">${uiPair("vsLearnGateCopy")}</p>` : ""}
      ${errors ? `<h3>${uiPair("vsErrorsThisRound")}</h3><ul class="vs-error-list">${errors}</ul>` : ""}
      ${missed.length ? `<h3>${uiPair("vsMissedWords")}</h3><p class="vs-missed">${missed.map((id) => glossaryLink(id)).join(" · ")}</p>` : ""}
      <div class="answer-actions">
        <button type="button" class="check-answer" data-vs-back data-vs-autofocus>${uiPair("vsBackToToday")}</button>
      </div>
      ${keysHint("vsKeysBack")}
    </section>`;
  }

  // --- Actions --------------------------------------------------------------------------------------

  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function resetStep() {
    clearTimer();
    pending = null;
    revealed = false;
    draft = "";
    feedback = null;
    scrollToFeedback = false;
  }

  function begin(task, setId) {
    resetStep();
    notice = "";
    resetArmed = false;
    session = sys().start(getLevel(), task, { setId: setId || null });
    if (!session) notice = "vsNothingToStart";
    onChange();
    draw();
  }

  // Hands the response to the engine. An answered question shows its feedback; the other steps move straight on.
  function answer(response) {
    const entry = current();
    if (!entry || entry.answered) return;
    clearTimer();
    const isItem = entry.type === "item";
    const given = isItem ? { ...response, latencyMs: shown.entry === entry ? Date.now() - shown.at : null } : response;
    const before = session.queue.length;
    const grade = sys().respond(session, given);
    if (grade === null) return;
    if (isItem && kindOf(entry.item) !== "T8") {
      feedback = { entry, grade, added: session.queue.length - before, response: given };
      pending = null;
      scrollToFeedback = true;
      onChange();
      draw();
      return;
    }
    next();
  }

  function next() {
    resetStep();
    if (session && !session.done) sys().advance(session);
    onChange();
    draw();
  }

  function choose(index) {
    const entry = current();
    if (entry?.type !== "item" || entry.answered) return;
    const kind = kindOf(entry.item);
    if (kind === "T8" || !(index >= 0 && index < entry.item.choices.length)) return;
    if (kind === "T2") tick(index);
    else answer({ choice: kind === "T6" ? [index, 1 - index] : index });
  }

  // Pick-two: ticks or unticks a word (`on` forces the state); a third tick replaces the oldest one.
  function tick(index, on) {
    const ticked = Array.isArray(pending) ? pending.filter((value) => value !== index) : [];
    const add = on ?? !(Array.isArray(pending) && pending.includes(index));
    pending = add ? [...ticked, index].slice(-2) : ticked;
    syncChoices();
  }

  // Shows the selection and enables Check in place, so the focus stays where it is.
  function syncChoices() {
    const view = root?.querySelector(".vocab-system");
    if (!view) return;
    const picked = Array.isArray(pending) ? pending : pending === null ? [] : [pending];
    for (const input of view.querySelectorAll("input[data-vs-choice]")) {
      const on = picked.includes(Number(input.value));
      input.checked = on;
      input.closest(".choice")?.classList.toggle("is-selected", on);
    }
    const button = view.querySelector("[data-vs-check]");
    if (button) button.disabled = !ready();
  }

  function check() {
    const entry = current();
    if (entry?.type !== "item" || entry.answered || !ready()) return;
    if (kindOf(entry.item) === "T2") answer({ choice: [...pending].sort((a, b) => a - b) });
    else choose(pending);
  }

  function reveal() {
    revealed = true;
    draw();
  }

  function back() {
    resetStep();
    session = null;
    notice = "";
    draw();
  }

  // Every answer given is already saved; a learning run picks up again at the start of the stage it was in.
  function leave() {
    notice = session && !session.done && LEARNING.has(session.kind) ? "vsLeaveNote" : "vsLeftNote";
    resetStep();
    session = null;
    onChange();
    draw();
  }

  function saveWriting() {
    const text = draft.trim();
    if (text) answer({ text });
  }

  // The first click asks for confirmation; the second erases the Vocab System progress of every level.
  function resetClick() {
    if (!resetArmed) {
      resetArmed = true;
      draw();
      return;
    }
    sys().resetAll();
    resetStep();
    session = null;
    resetArmed = false;
    notice = "vsResetDone";
    onChange();
    draw();
  }

  // --- Events ---------------------------------------------------------------------------------------

  // data-vs-* attribute (as a dataset name) → action, for the buttons of every screen.
  const BUTTON_ACTIONS = [
    ["vsStart", (button) => begin(button.dataset.vsStart, button.dataset.vsSet)],
    ["vsLeave", leave],
    ["vsBack", back],
    ["vsKnown", (button) => answer({ known: button.dataset.vsKnown === "yes" })],
    ["vsContinue", next],
    ["vsReveal", reveal],
    ["vsRecalled", (button) => answer({ recalled: button.dataset.vsRecalled === "yes" })],
    ["vsCheck", check],
    ["vsNext", next],
    ["vsSave", saveWriting],
    ["vsSkipWrite", next],
    ["vsReset", resetClick]
  ];

  // `view` is rebuilt on every render, so its listeners never pile up.
  function wire(view) {
    view.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      const action = button && view.contains(button) ? BUTTON_ACTIONS.find(([name]) => name in button.dataset) : null;
      if (action) {
        if (!button.disabled) action[1](button);
        return;
      }
      // A pointer click on a choice answers at once; the keyboard (detail 0) only selects, so arrow keys never
      // answer by accident. The label's second, synthetic click finds the question answered and stops here.
      // Pick-two ticks go through "change".
      const input = event.target.closest("label.choice")?.querySelector("input[type='radio'][data-vs-choice]");
      const entry = current();
      if (!input || input.disabled || entry?.type !== "item" || entry.answered) return;
      if (event.detail > 0) choose(Number(input.value));
      else {
        pending = Number(input.value);
        syncChoices();
      }
    });
    view.addEventListener("change", (event) => {
      const input = event.target;
      if (input.matches("[data-vs-exam]")) {
        const ok = sys().setExamDate(input.value);
        const note = view.querySelector("[data-vs-exam-note]");
        if (note) note.innerHTML = examNoteHtml(sys().today(getLevel()), ok);
        onChange();
        return;
      }
      const entry = current();
      if (!input.matches("input[data-vs-choice]") || entry?.type !== "item" || entry.answered) return;
      if (input.type === "checkbox") tick(Number(input.value), input.checked);
      else if (input.checked) {
        pending = Number(input.value);
        syncChoices();
      }
    });
    view.addEventListener("input", (event) => {
      if (!event.target.matches("[data-vs-text]")) return;
      draft = event.target.value;
      const save = view.querySelector("[data-vs-save]");
      if (save) save.disabled = !draft.trim();
    });
    view.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing && event.target.matches("[data-vs-text]")) {
        event.preventDefault();
        saveWriting();
      }
    });
    for (const details of view.querySelectorAll("[data-vs-details]")) {
      details.addEventListener("toggle", () => {
        if (details.open) openDetails.add(details.dataset.vsDetails);
        else openDetails.delete(details.dataset.vsDetails);
      });
    }
  }

  // --- Time limits (T4 and T7) ------------------------------------------------------------------------

  const hiddenNow = () => (typeof document !== "undefined" && document.hidden) || !root?.isConnected || Boolean(root.closest("[hidden]"));

  // The limit runs only while the question is on screen. If the page or the tab is hidden when it runs out, the
  // question is not marked late: it starts again, with the full limit, when it is shown next.
  function armTimer() {
    clearTimer();
    const entry = current();
    const limit = entry?.type === "item" ? entry.item.timeLimitMs : 0;
    if (!limit || entry.answered || shown.entry !== entry || shown.stale) return;
    timer = setTimeout(onTimeout, Math.max(0, limit - (Date.now() - shown.at)));
  }

  function onTimeout() {
    timer = null;
    const entry = current();
    if (!entry || entry.answered || entry !== shown.entry) return;
    if (hiddenNow()) {
      shown.stale = true;
      return;
    }
    answer({ choice: null, timedOut: true });
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        if (timer === null) return;
        clearTimer();
        shown.stale = true;
      } else if (shown.stale && !hiddenNow()) {
        // Restarts the question's time limit; the focus moves only if it was in the view.
        render(root);
      }
    });
  }

  // --- Rendering --------------------------------------------------------------------------------------

  // A selector for the focused control, to focus its counterpart once the view is rebuilt (a language switch).
  function focusedKey(active) {
    if (active.id) return `#${globalThis.CSS?.escape ? CSS.escape(active.id) : active.id}`;
    const parts = [...active.attributes]
      .filter((attribute) => attribute.name.startsWith("data-vs-") && attribute.name !== "data-vs-autofocus" && attribute.name !== "data-vs-focus")
      .map((attribute) => (attribute.value ? `[${attribute.name}="${attribute.value.replace(/["\\]/g, "\\$&")}"]` : `[${attribute.name}]`));
    return parts.length ? parts.join("") : null;
  }

  // After an action in the view the focus follows the work: the Next button once a question is answered, the new
  // step (or screen) after moving on, else the control that had it. A rebuild started elsewhere (the tab, the
  // language or the level) leaves the focus alone unless it was inside the view.
  function placeFocus(container, { internal, fresh, focusKey, hadFocus }) {
    const toFeedback = scrollToFeedback;
    scrollToFeedback = false;
    if (container.closest("[hidden]") || (!internal && !hadFocus)) return;
    const pick = (...selectors) => selectors.filter(Boolean).map((selector) => container.querySelector(selector)).find((element) => element && !element.disabled);
    const behavior = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (internal && toFeedback) {
      pick("[data-vs-next]")?.focus({ preventScroll: true });
      container.querySelector(".answer-feedback")?.scrollIntoView({ block: "nearest", behavior });
    } else if (internal && fresh) {
      pick("[data-vs-autofocus]", "[data-vs-focus]")?.focus({ preventScroll: true });
      pick(".vs-progress", ".vs-summary h2", ".section-heading")?.scrollIntoView({ block: "nearest", behavior });
    } else {
      pick(focusKey, "[data-vs-autofocus]", "[data-vs-focus]")?.focus({ preventScroll: true });
    }
  }

  // `internal`: the rebuild follows an action in the view (the app calls render() itself for tabs, language and level).
  function render(container, internal = false) {
    if (!container) return;
    root = container;
    clearTimer();
    if (session && session.level !== getLevel()) {
      // The level switch ends the round, as leaving it would.
      notice = session.done ? "" : LEARNING.has(session.kind) ? "vsLeaveNote" : "vsLeftNote";
      session = null;
      resetStep();
    }
    const entry = current();
    const screen = !session ? "today" : session.done ? "summary" : "step";
    const fresh = entry !== shown.entry || screen !== shownScreen;
    if (entry !== shown.entry || shown.stale) shown = { entry, at: Date.now(), stale: false };
    shownScreen = screen;
    const active = typeof document === "undefined" ? null : document.activeElement;
    const hadFocus = Boolean(active) && active !== container && container.contains(active);
    const focusKey = hadFocus ? focusedKey(active) : null;
    const body = screen === "today" ? todayHtml() : screen === "summary" ? summaryHtml() : stepHtml();
    container.innerHTML = `<div class="vocab-system">${body}</div>`;
    wire(container.firstElementChild);
    armTimer();
    placeFocus(container, { internal, fresh, focusKey, hadFocus });
  }

  // --- Keys -------------------------------------------------------------------------------------------

  // The choice a key names: 1–5 or A–E, and + − 0 for a connotation question.
  function choiceIndex(item, key) {
    const count = item.choices.length;
    if (kindOf(item) === "T4" && POLARITY_KEYS[key]) return item.choices.findIndex((option) => option.pol === POLARITY_KEYS[key]);
    if (/^[1-9]$/.test(key)) return Number(key) <= count ? Number(key) - 1 : -1;
    return key.length === 1 ? LETTERS.slice(0, count).indexOf(key.toUpperCase()) : -1;
  }

  function onKey(event) {
    if (!session || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const { target, key } = event;
    const tag = target?.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
    if (tag === "INPUT" && !target.matches("[data-vs-choice]")) return;
    if ((key === "Enter" || key === " ") && ["BUTTON", "A", "SUMMARY"].includes(tag)) return;
    if (hiddenNow()) return;
    // The focus moves while the key is handled; cancelling it keeps the newly focused button from receiving it too.
    const act = (action) => {
      event.preventDefault();
      action();
    };
    if (session.done) {
      if (key === "Enter") act(back);
      return;
    }
    const entry = current();
    if (!entry) return;
    const yes = key === "1" || key.toLowerCase() === "y";
    const no = key === "2" || key.toLowerCase() === "n";
    if (entry.type === "known") {
      if (yes || no) act(() => answer({ known: yes }));
    } else if (entry.type === "card") {
      if (key === "Enter" || key === " ") act(next);
    } else if (entry.type === "recall") {
      if (!revealed && (key === "Enter" || key === " ")) act(reveal);
      else if (revealed && (yes || no)) act(() => answer({ recalled: yes }));
    } else if (entry.type === "item" && kindOf(entry.item) !== "T8") {
      if (entry.answered) {
        if (key === "Enter") act(next);
      } else if (key === "Enter") {
        if (ready()) act(check);
      } else {
        const index = choiceIndex(entry.item, key);
        if (index >= 0) act(() => choose(index));
      }
    }
  }

  return {
    render,
    keydown: onKey,
    // After the signed-in user changes: that user's saved progress is read again.
    reload() {
      resetStep();
      system?.reload();
      session = null;
      notice = "";
      resetArmed = false;
    }
  };
}
