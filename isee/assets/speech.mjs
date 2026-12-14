// Pronounces English words. Glossary headwords play a recorded clip (assets/audio/, made by
// scripts/generate-audio.py with a natural-sounding voice); any other word, or a clip that fails to
// play, is read by the browser's built-in speech synthesis (Web Speech API) instead.
// Speaker buttons are plain markup (speakButtonHtml); one delegated click handler speaks them
// (wireSpeakButtons), and they stay hidden unless the browser can play sound (the "can-speak" class).

import { escapeHtml } from "./rich-text.mjs?v=202612140336";
import { CLIP_REVISION, CLIP_SLUGS, CLIP_VOICE } from "./audio-clips.mjs?v=202612140336";

const CLIP_DIRECTORY = new URL(`audio/${CLIP_VOICE}/`, import.meta.url);

// For the speech-synthesis fallback, higher-quality system voices come first: downloaded Premium and
// Enhanced Apple voices, then Microsoft "Natural"/online voices, then Google's voices.
const VOICE_QUALITY = [/premium/i, /enhanced/i, /\b(?:natural|neural|online)\b/i, /^google\b/i];

// Then clear voices by name (macOS/iOS, Chrome, Edge/Windows); any other English voice comes after them.
const PREFERRED_VOICES = [
  "Samantha", "Ava", "Allison", "Susan", "Alex", "Tom", "Nicky", "Aaron",
  "Google US English", "Microsoft Aria", "Microsoft Jenny", "Microsoft Guy", "Microsoft Zira", "Microsoft David",
  "Karen", "Daniel", "Moira", "Tessa", "Serena", "Fiona", "Google UK English Female", "Google UK English Male"
];
// macOS novelty and character voices are also tagged en-US, but should never read a vocabulary word.
const NOVELTY_VOICES = /^(?:Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred|Junior|Kathy|Ralph|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/i;

const SPEAKER_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';

// The words to say: "Pi (π)" → "Pi", "Of (in Word Problems)" → "Of".
export function speakableText(text) {
  const full = String(text ?? "").replace(/\s+/g, " ").trim();
  return full.replace(/\s*\([^)]*\)/g, "").trim() || full;
}

// The recorded clip's file name: "Least Common Denominator (LCD)" → "least-common-denominator", "Cliché" → "cliche".
export function clipSlug(text) {
  return speakableText(text)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// The revision changes whenever the clips are re-recorded, so browsers fetch the new files.
export function clipUrl(slug, directory = CLIP_DIRECTORY, revision = CLIP_REVISION) {
  return new URL(`${slug}.mp3?r=${revision}`, directory).href;
}

export function chooseVoice(voices) {
  const english = [...(voices ?? [])].filter((voice) => /^en(?:[-_]|$)/i.test(voice?.lang ?? "") && !NOVELTY_VOICES.test(voice.name ?? ""));
  const rank = (voice) => {
    const description = `${voice.name ?? ""} ${voice.voiceURI ?? ""}`;
    const quality = VOICE_QUALITY.findIndex((pattern) => pattern.test(description));
    const preferred = PREFERRED_VOICES.findIndex((name) => (voice.name ?? "").startsWith(name));
    return [
      quality === -1 ? VOICE_QUALITY.length : quality,
      preferred === -1 ? PREFERRED_VOICES.length : preferred,
      /^en[-_]US$/i.test(voice.lang) ? 0 : 1,
      voice.localService ? 0 : 1,
      voice.default ? 0 : 1
    ];
  };
  const compare = (a, b) => {
    const left = rank(a);
    const right = rank(b);
    for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return left[index] - right[index];
    return 0;
  };
  return english.sort(compare)[0] ?? null;
}

// `labelFor(text)` names the button for screen readers and the hover tooltip, e.g. "Pronounce Numerator".
export function speakButtonHtml(word, labelFor = (text) => `Pronounce ${text}`) {
  const text = speakableText(word);
  const label = labelFor(text);
  return `<button type="button" class="speak-button" data-speak="${escapeHtml(text)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${SPEAKER_ICON}</button>`;
}

// `clips` is the set of recorded slugs and `urlFor(slug)` their address; both are replaceable for tests.
export function createSpeaker(win = globalThis, { clips = CLIP_SLUGS, urlFor = clipUrl } = {}) {
  const synth = win?.speechSynthesis;
  const Utterance = win?.SpeechSynthesisUtterance;
  const canSynthesize = Boolean(synth && typeof synth.speak === "function" && typeof Utterance === "function");
  const AudioClip = win?.Audio;
  const canPlayClips = typeof AudioClip === "function" && clips.size > 0 && Boolean(new AudioClip().canPlayType?.("audio/mpeg"));
  const supported = canSynthesize || canPlayClips;
  let voice = null;
  // What is being said: { button, audio } for a clip or { button, utterance } for synthesized speech.
  // Holding the utterance also stops Chrome from garbage-collecting it mid-word, which would swallow its end event.
  let current = null;
  const refreshVoice = () => {
    voice = chooseVoice(synth.getVoices?.() ?? []);
  };
  if (canSynthesize) {
    refreshVoice();
    synth.addEventListener?.("voiceschanged", refreshVoice);
  }
  // Only the word still being said may clear the mark: a stopped clip or cancelled utterance reports its end late.
  const finish = (entry) => {
    if (!current || current !== entry) return;
    entry.button?.classList?.remove("is-speaking");
    current = null;
  };
  const stop = () => {
    const entry = current;
    current = null;
    entry?.button?.classList?.remove("is-speaking");
    entry?.audio?.pause();
    if (canSynthesize) synth.cancel();
  };

  function synthesize(words, entry) {
    if (!canSynthesize) {
      finish(entry);
      return null;
    }
    if (!voice) refreshVoice();
    const utterance = new Utterance(words);
    utterance.lang = voice?.lang?.replace("_", "-") ?? "en-US";
    if (voice) utterance.voice = voice;
    utterance.rate = 0.9;
    entry.utterance = utterance;
    utterance.onend = () => finish(entry);
    utterance.onerror = () => finish(entry);
    // Some systems never report the end (for example with no voice installed); a word is read well within this.
    win.setTimeout?.(() => finish(entry), 6000);
    synth.speak(utterance);
    return utterance;
  }

  function playClip(slug, words, entry) {
    const audio = new AudioClip(urlFor(slug));
    entry.audio = audio;
    // A clip that cannot be loaded or played is read by speech synthesis instead, once.
    const fallBack = () => {
      if (current !== entry || entry.audio !== audio) return;
      entry.audio = null;
      synthesize(words, entry);
    };
    const done = () => {
      if (entry.audio === audio) finish(entry);
    };
    audio.addEventListener("ended", done);
    audio.addEventListener("pause", done);
    audio.addEventListener("error", fallBack);
    audio.play()?.catch?.(fallBack);
    // A stalled download should not leave the button marked forever.
    win.setTimeout?.(() => {
      if (current !== entry || entry.audio !== audio) return;
      audio.pause();
      finish(entry);
    }, 8000);
    return audio;
  }

  function speak(text, button = null) {
    if (!supported) return null;
    const words = speakableText(text);
    if (!words) return null;
    // A new click interrupts whatever is still being said.
    stop();
    const entry = { button };
    current = entry;
    button?.classList?.add("is-speaking");
    const slug = clipSlug(words);
    return canPlayClips && clips.has(slug) ? playClip(slug, words, entry) : synthesize(words, entry);
  }

  return { supported, speak };
}

// One listener for every speaker button, including ones rendered later.
export function wireSpeakButtons(doc, speaker) {
  doc.documentElement.classList.toggle("can-speak", speaker.supported);
  doc.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-speak]");
    if (!button) return;
    event.preventDefault();
    speaker.speak(button.dataset.speak, button);
  });
}
