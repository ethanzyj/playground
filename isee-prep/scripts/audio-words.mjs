#!/usr/bin/env node
// Prints, as JSON, every glossary headword that gets a recorded pronunciation clip:
// [{ "slug": "least-common-denominator", "text": "Least Common Denominator", "pos": "" }, …]
// scripts/generate-audio.py reads this list; the slug is the clip's file name (see clipSlug in assets/speech.mjs).

import { GLOSSARY } from "../assets/data.mjs";
import { clipSlug, speakableText } from "../assets/speech.mjs";

const words = new Map();
for (const term of GLOSSARY) {
  const text = speakableText(term.en);
  const slug = clipSlug(text);
  if (slug && !words.has(slug)) words.set(slug, { slug, text, pos: term.pos ?? "" });
}
process.stdout.write(`${JSON.stringify([...words.values()].sort((a, b) => a.slug.localeCompare(b.slug)))}\n`);
