// The site shows one ISEE level at a time (Middle by default), or all three levels together ("all").
// These pure helpers decide which concepts, problems and glossary terms belong to a level and which
// level a link should switch to, so every tab applies the same rule.

import { LEVELS, DEFAULT_LEVEL, ALL_LEVEL } from "./taxonomy.mjs?v=202612140700";

export { DEFAULT_LEVEL };
export const ALL_LEVELS = ALL_LEVEL.id;

const ORDER = LEVELS.map((level) => level.id);

// A real exam level (lower, middle or upper). "all" is only a viewing scope; see isScope.
export function isLevel(value) {
  return ORDER.includes(value);
}

export function normalizeLevel(value) {
  return isLevel(value) ? value : DEFAULT_LEVEL;
}

// Anything the top-bar menu can be set to: a level or all levels.
export function isScope(value) {
  return value === ALL_LEVELS || isLevel(value);
}

export function normalizeScope(value) {
  return isScope(value) ? value : DEFAULT_LEVEL;
}

export function conceptInLevel(concept, level) {
  return concept.levels.includes(level);
}

// A vocabulary word has one home level and may also be taught at others (`alsoLevels`).
// Math and reading/writing terms are shared, so they are in scope whenever a concept
// they explain is tested at the level.
export function termInLevel(term, level, conceptById) {
  if (term.kind === "vocab") return term.level === level || (term.alsoLevels ?? []).includes(level);
  return term.conceptIds.some((id) => {
    const concept = conceptById.get(id);
    return concept ? conceptInLevel(concept, level) : false;
  });
}

// The level to show for a link: stay on `current` when the target exists there (every target is in "all"),
// otherwise move to the closest level that has it (the higher one on a tie).
export function nearestLevel(available, current) {
  if (current === ALL_LEVELS || available.includes(current)) return current;
  const from = ORDER.indexOf(current);
  const distance = (level) => Math.abs(ORDER.indexOf(level) - from);
  return [...available].sort((a, b) => distance(a) - distance(b) || ORDER.indexOf(b) - ORDER.indexOf(a))[0] ?? current;
}

// Builds a (cached) lookup from a level id, or "all", to everything that is in scope for it.
export function createLevelScopes({ topics, concepts, problems, glossary }) {
  const conceptById = new Map(concepts.map((concept) => [concept.id, concept]));
  const cache = new Map();
  return function scopeFor(level) {
    const id = normalizeScope(level);
    const every = id === ALL_LEVELS;
    const inScope = (test) => (every ? ORDER.some(test) : test(id));
    if (!cache.has(id)) {
      const levelConcepts = concepts.filter((concept) => inScope((one) => conceptInLevel(concept, one)));
      const conceptIds = new Set(levelConcepts.map((concept) => concept.id));
      cache.set(id, {
        level: id,
        concepts: levelConcepts,
        conceptIds,
        topics: topics
          .map((topic) => ({ ...topic, concepts: topic.concepts.filter((concept) => conceptIds.has(concept.id)) }))
          .filter((topic) => topic.concepts.length),
        problems: problems.filter((problem) => every || problem.level === id),
        glossary: glossary.filter((term) => inScope((one) => termInLevel(term, one, conceptById)))
      });
    }
    return cache.get(id);
  };
}
