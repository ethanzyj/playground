// Some features (timed practice, the Vocab System) work on one level at a time. When the top bar is
// set to "All Levels" they show these buttons instead; app.mjs switches the site to the chosen level.

import { LEVELS } from "./taxonomy.mjs?v=202612140700";
import { escapeHtml } from "./rich-text.mjs?v=202612140700";

export function levelPickerHtml(i18n, copyKey) {
  const buttons = LEVELS
    .map((level) => `<button type="button" class="mastery" data-pick-level="${level.id}">${escapeHtml(i18n.levelText(level.id))}</button>`)
    .join("");
  return `
    <div class="level-picker" role="group" aria-label="${escapeHtml(i18n.uiText("chooseLevel"))}">
      <p>${i18n.uiPair(copyKey)}</p>
      <div class="level-picker-buttons">${buttons}</div>
    </div>`;
}
