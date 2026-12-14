// Word practice screen: choose what to practise, answer one question at a time with
// instant feedback, then see the words to review. Questions come from word-practice.mjs.

import { escapeHtml, withBlanks, slugifyTerm } from "./rich-text.mjs?v=202612140336";
import {
  QUESTION_TYPES,
  createWordBank,
  createContext,
  buildSession,
  summarizeEligibility,
  findForms
} from "./word-practice.mjs?v=202612140336";

const TYPE_LABEL = { synonym: "wpTypeSynonym", sentence: "wpTypeSentence" };
const INSTRUCTION = { synonym: "wpInstructionSynonym", sentence: "wpInstructionSentence" };
const LENGTHS = [5, 10, 20];

export function createWordPractice({ i18n, view, glossary, getLevelTerms, getLevel, lookup, deepLink, speakButton = () => "", isMastered, toggleMastery }) {
  const { uiText, uiHtml, uiPair, textPair, plainTextPair } = i18n;
  const bank = createWordBank(glossary);
  const settings = { type: "mixed", words: "unmastered", theme: "all", count: 10 };
  let session = null;
  let pending = null;
  let notice = "";
  let root = null;

  const themeOf = (terms) => {
    const themes = new Map();
    for (const term of terms) if (!themes.has(term.categoryEn)) themes.set(term.categoryEn, term.categoryZh);
    return [...themes].sort((a, b) => a[0].localeCompare(b[0]));
  };

  function selectedTerms(terms) {
    return terms.filter((term) => (settings.theme === "all" || term.categoryEn === settings.theme)
      && (settings.words === "all" || !isMastered(term.en)));
  }

  const typeList = () => (settings.type === "mixed" ? QUESTION_TYPES : [settings.type]);

  // Builds a session from `chosen` words; distractors always come from the whole level.
  function start(chosen) {
    const terms = getLevelTerms();
    const questions = buildSession(createContext(bank, terms), { terms: chosen ?? selectedTerms(terms), types: typeList(), count: settings.count });
    pending = null;
    if (!questions.length) {
      session = null;
      notice = "wpNoWords";
      return false;
    }
    notice = "";
    session = { level: getLevel(), questions, index: 0, answers: [], finished: false };
    return true;
  }

  function check(picked) {
    const question = session.questions[session.index];
    if (session.answers[session.index]) return;
    session.answers[session.index] = { picked, correct: picked === question.answer };
    pending = null;
    draw();
  }

  function next() {
    if (!session.answers[session.index]) return;
    if (session.index + 1 >= session.questions.length) session.finished = true;
    else session.index += 1;
    pending = null;
    draw();
  }

  const draw = () => render(root);

  // --- Settings screen -----------------------------------------------------------------

  function settingsHtml() {
    const terms = getLevelTerms();
    const themes = themeOf(terms);
    if (settings.theme !== "all" && !themes.some(([en]) => en === settings.theme)) settings.theme = "all";
    const chosen = selectedTerms(terms);
    const totals = summarizeEligibility(createContext(bank, terms), chosen);
    if (settings.type !== "mixed" && !totals[settings.type]) settings.type = "mixed";
    const option = (value, label, current, disabled = false) => `<option value="${escapeHtml(value)}"${String(current) === String(value) ? " selected" : ""}${disabled ? " disabled" : ""}>${escapeHtml(label)}</option>`;
    const typeOptions = [option("mixed", uiText("wpTypeMixed"), settings.type)]
      .concat(QUESTION_TYPES.map((type) => option(type, `${uiText(TYPE_LABEL[type])} (${totals[type]})`, settings.type, totals[type] === 0)));
    const wordOptions = [option("unmastered", uiText("wpWordsUnmastered"), settings.words), option("all", uiText("wpWordsAll"), settings.words)];
    const themeOptions = [option("all", uiText("wpAllThemes"), settings.theme)]
      .concat(themes.map(([en, zh]) => option(en, plainTextPair(zh, en), settings.theme)));
    const lengthOptions = LENGTHS.map((count) => option(count, String(count), settings.count));
    const select = (key, label, options) => `<label><span>${uiHtml(label)}</span><select data-wp-setting="${key}">${options.join("")}</select></label>`;
    return `
      <div class="section-heading">
        <div>
          <p class="eyebrow">${uiPair("wpEyebrow")}</p>
          <h2>${uiPair("wordPractice")}</h2>
          <p class="result-count">${chosen.length} ${uiHtml("wpWordsInSet")}</p>
        </div>
      </div>
      <p class="muted word-practice-intro">${uiHtml("wpIntro")}</p>
      <div class="word-practice-settings">
        ${select("type", "wpQuestionType", typeOptions)}
        ${select("words", "wpWords", wordOptions)}
        ${select("theme", "wpTheme", themeOptions)}
        ${select("count", "wpLength", lengthOptions)}
      </div>
        ${!chosen.length ? `<p class="answer-hint" role="alert">${uiHtml("wpNoWords")}</p>` : notice ? `<p class="answer-hint" role="alert">${uiHtml(notice)}</p>` : ""}
      <div class="answer-actions">
        <button type="button" class="check-answer" data-wp-start${chosen.length ? "" : " disabled"}>${uiHtml("wpStart")}</button>
      </div>`;
  }

  // --- Question screen -----------------------------------------------------------------

  function glossHtml(term) {
    const forms = findForms(term.exampleEn, term.en);
    let sentence = "";
    let cursor = 0;
    for (const hit of forms) {
      sentence += escapeHtml(term.exampleEn.slice(cursor, hit.start)) + `<mark class="word-practice-hit">${escapeHtml(hit.text)}</mark>`;
      cursor = hit.end;
    }
    sentence += escapeHtml(term.exampleEn.slice(cursor));
    const chips = (words) => words.map((word) => `<span class="synonym-chip">${escapeHtml(word)}</span>`).join("");
    const mastered = isMastered(term.en);
    const label = uiText(mastered ? "mastered" : "markGlossaryMastered");
    return `
      <div class="word-practice-word">
        <h4>${escapeHtml(term.en)}${speakButton(term.en)} <span class="word-practice-zh" lang="zh">${escapeHtml(term.zh)}</span> <span class="pos-chip">${escapeHtml(term.pos)}</span></h4>
        <p>${textPair(escapeHtml(term.noteZh), escapeHtml(term.noteEn))}</p>
        <p class="glossary-example">${textPair(escapeHtml(term.exampleZh), `<em>${sentence}</em>`)}</p>
        ${term.synonyms?.length ? `<p class="glossary-synonyms"><span class="glossary-action-label">${uiHtml("synonymsLabel")}</span> ${chips(term.synonyms)}</p>` : ""}
        <div class="answer-actions">
          <button type="button" class="check-answer" data-wp-next>${uiHtml(session.index + 1 >= session.questions.length ? "wpSeeResults" : "wpNext")}</button>
          <button type="button" class="mastery glossary-mastery ${mastered ? "complete" : ""}" data-wp-mastery="${escapeHtml(term.en)}" aria-pressed="${mastered}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="7.5"/><path d="m6.8 10.1 2.1 2.1 4.5-4.5"/></svg>
          </button>
          <a class="text-button" href="${deepLink("term", slugifyTerm(term.en))}" target="_blank" rel="noopener">${uiHtml("openInGlossary")}</a>
        </div>
      </div>`;
  }

  function questionHtml() {
    const question = session.questions[session.index];
    const answer = session.answers[session.index];
    const term = lookup(question.word);
    const correctCount = session.answers.filter((item) => item?.correct).length;
    const stem = question.type === "sentence"
      ? `<p class="problem-stem">${withBlanks(escapeHtml(question.stem))}</p>`
      : `<p class="problem-stem stem-word">${escapeHtml(question.stem)}${speakButton(question.stem)} <span class="pos-chip">${escapeHtml(question.pos)}</span></p>`;
    const hint = question.type === "sentence" && question.surface.toLowerCase() !== question.word.toLowerCase()
      ? `<p class="muted word-practice-hint">${uiHtml("wpEndingHint")}</p>`
      : "";
    // Chinese glosses appear only after answering, so they cannot give the answer away.
    const choicesZh = answer ? question.choices.map((choice) => lookup(choice)?.zh ?? "") : undefined;
    const choices = view.choicesHtml({ choices: question.choices, answer: question.answer, choicesZh }, {
      name: "wpChoice",
      selected: answer ? answer.picked : pending,
      mode: answer ? "locked" : "open"
    });
    const tone = answer ? (answer.correct ? "is-correct" : "is-incorrect") : "";
    const result = answer
      ? `<div class="answer-feedback ${tone}" role="status" aria-live="polite">
          <p class="answer-result"><strong>${uiHtml(answer.picked === null ? "wpSkipped" : answer.correct ? "wpCorrect" : "wpIncorrect")}</strong>
            ${answer.correct ? "" : `${uiHtml("wpAnswerIs")} <strong>${escapeHtml(question.choices[question.answer])}</strong>`}</p>
          ${term ? glossHtml(term) : ""}
        </div>`
      : `<div class="answer-actions">
          <button type="button" class="check-answer" data-wp-check${pending === null ? " disabled" : ""}>${uiHtml("wpCheck")}</button>
          <button type="button" class="text-button" data-wp-skip>${uiHtml("wpSkip")}</button>
        </div>`;
    return `
      <div class="word-practice-progress">
        <span><strong>${session.index + 1} / ${session.questions.length}</strong> · ${correctCount} ${uiHtml("wpCorrectCount")}</span>
        <progress value="${session.index + (answer ? 1 : 0)}" max="${session.questions.length}" aria-label="${escapeHtml(uiText("wpQuestion"))}"></progress>
        <button type="button" class="text-button" data-wp-end>${uiHtml("wpEnd")}</button>
      </div>
      <article class="problem-card word-practice-card ${answer ? (answer.correct ? "answered-correct" : "answered-incorrect") : ""}">
        <p class="eyebrow">${uiHtml(TYPE_LABEL[question.type])}</p>
        <div class="problem-statement">
          <p class="problem-instruction">${uiPair(INSTRUCTION[question.type])}</p>
          ${stem}
          ${hint}
        </div>
        ${choices}
        ${result}
      </article>`;
  }

  // --- Results screen ------------------------------------------------------------------

  function resultsHtml() {
    const total = session.questions.length;
    const right = session.answers.filter((item) => item?.correct).length;
    const missed = session.questions.filter((_, index) => !session.answers[index]?.correct);
    const row = (question, index) => {
      const term = lookup(question.word);
      const ok = session.answers[index]?.correct;
      return `<li class="${ok ? "is-correct" : "is-incorrect"}">
        <span class="word-practice-mark" aria-label="${escapeHtml(uiText(ok ? "correct" : "incorrect"))}">${ok ? "✓" : "✗"}</span>
        <a href="${deepLink("term", slugifyTerm(question.word))}" target="_blank" rel="noopener">${escapeHtml(question.word)}</a>
        <span class="muted" lang="zh">${escapeHtml(term?.zh ?? "")}</span>
        <span class="muted word-practice-kind">${uiHtml(TYPE_LABEL[question.type])}</span>
      </li>`;
    };
    return `
      <div class="section-heading">
        <div>
          <p class="eyebrow">${uiPair("wpEyebrow")}</p>
          <h2>${uiPair("wpResults")}</h2>
        </div>
      </div>
      <div class="word-practice-score">
        <strong>${right} / ${total}</strong>
        <progress value="${right}" max="${total}" aria-label="${escapeHtml(uiText("wpResults"))}"></progress>
        ${missed.length ? "" : `<p>${uiHtml("wpAllCorrect")}</p>`}
      </div>
      <ul class="word-practice-review">${session.questions.map(row).join("")}</ul>
      <div class="answer-actions">
        ${missed.length ? `<button type="button" class="check-answer" data-wp-missed>${uiHtml("wpPracticeMissed")}</button>` : ""}
        <button type="button" class="${missed.length ? "mastery" : "check-answer"}" data-wp-again>${uiHtml("wpAgain")}</button>
        <button type="button" class="text-button" data-wp-settings>${uiHtml("wpChangeSettings")}</button>
      </div>`;
  }

  // --- Rendering and events ------------------------------------------------------------

  function render(container) {
    root = container;
    if (!container) return;
    if (session && session.level !== getLevel()) session = null;
    container.innerHTML = `<div class="word-practice">${!session ? settingsHtml() : session.finished ? resultsHtml() : questionHtml()}</div>`;
    wire(container);
  }

  function wire(container) {
    const on = (selector, handler) => container.querySelectorAll(selector).forEach((element) => element.addEventListener("click", handler));
    container.querySelectorAll("[data-wp-setting]").forEach((select) => {
      select.addEventListener("change", () => {
        const key = select.dataset.wpSetting;
        settings[key] = key === "count" ? Number(select.value) : select.value;
        notice = "";
        draw();
      });
    });
    on("[data-wp-start]", () => {
      start();
      draw();
    });
    on("[data-wp-again]", () => {
      start();
      draw();
    });
    on("[data-wp-missed]", () => {
      const missed = session.questions.filter((_, index) => !session.answers[index]?.correct).map((question) => lookup(question.word)).filter(Boolean);
      start(missed);
      draw();
    });
    on("[data-wp-settings]", () => {
      session = null;
      notice = "";
      draw();
    });
    on("[data-wp-end]", () => {
      if (session.answers.some(Boolean)) session.finished = true;
      else session = null;
      draw();
    });
    on("[data-wp-skip]", () => check(null));
    on("[data-wp-check]", () => {
      if (pending !== null) check(pending);
    });
    on("[data-wp-next]", next);
    on("[data-wp-mastery]", (event) => {
      const button = event.currentTarget;
      toggleMastery(button.dataset.wpMastery);
      const mastered = isMastered(button.dataset.wpMastery);
      const label = uiText(mastered ? "mastered" : "markGlossaryMastered");
      button.classList.toggle("complete", mastered);
      button.setAttribute("aria-pressed", String(mastered));
      button.setAttribute("aria-label", label);
      button.title = label;
    });
    // A pointer click answers at once; the keyboard only selects, so arrow keys never answer by accident.
    container.querySelectorAll(".problem-choices[data-mode='open'] .choice").forEach((label, index) => {
      label.addEventListener("click", (event) => {
        if (!session || session.answers[session.index]) return;
        if (event.detail > 0) {
          check(index);
          return;
        }
        pending = index;
        const button = container.querySelector("[data-wp-check]");
        if (button) button.disabled = false;
      });
    });
    const feedback = container.querySelector(".answer-feedback");
    if (feedback) {
      container.querySelector("[data-wp-next]")?.focus({ preventScroll: true });
      feedback.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
  }

  // Keyboard: 1-4 / A-D answer, Enter checks the selected option or moves on.
  function onKey(event) {
    if (!session || session.finished || event.ctrlKey || event.metaKey || event.altKey) return;
    const tag = event.target.tagName;
    const answer = session.answers[session.index];
    if (event.key === "Enter") {
      if (tag === "BUTTON" || tag === "A" || tag === "SELECT") return;
      // Focus moves to the new button while this key is handled; cancelling stops that button from also receiving Enter.
      if (answer) {
        event.preventDefault();
        next();
      } else if (pending !== null) {
        event.preventDefault();
        check(pending);
      }
      return;
    }
    if (answer || tag === "SELECT" || tag === "TEXTAREA" || (tag === "INPUT" && event.target.type !== "radio")) return;
    const index = "1234".indexOf(event.key) >= 0 ? "1234".indexOf(event.key) : "abcd".indexOf(event.key.toLowerCase());
    if (index >= 0 && index < session.questions[session.index].choices.length) {
      event.preventDefault();
      check(index);
    }
  }

  return {
    render,
    keydown: onKey,
    // Starts a round on exactly these words (the Glossary's "Practise these words" button); false if no question can be made.
    practice(terms) {
      return start(terms);
    },
    // Drops the running session (for example after the account's progress is replaced).
    reset() {
      session = null;
      pending = null;
      notice = "";
    }
  };
}
