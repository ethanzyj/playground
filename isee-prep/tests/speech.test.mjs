import { test } from "node:test";
import assert from "node:assert/strict";
import { speakableText, chooseVoice, clipSlug, clipUrl, createSpeaker, speakButtonHtml } from "../assets/speech.mjs";

test("speakableText reads the term, not its abbreviation or note in brackets", () => {
  assert.equal(speakableText("Numerator"), "Numerator");
  assert.equal(speakableText("Least Common Denominator (LCD)"), "Least Common Denominator");
  assert.equal(speakableText("Pi (π)"), "Pi");
  assert.equal(speakableText("Of (in Word Problems)"), "Of");
  assert.equal(speakableText("  A.M.   and P.M. "), "A.M. and P.M.");
  assert.equal(speakableText("(x)"), "(x)", "a term that is only brackets is read as written");
});

test("speakButtonHtml carries the cleaned word and an escaped label", () => {
  const html = speakButtonHtml("Pi (π)", (text) => `Pronounce "${text}"`);
  assert.match(html, /data-speak="Pi"/);
  assert.match(html, /aria-label="Pronounce &quot;Pi&quot;"/);
  assert.match(html, /type="button"/);
});

const voice = (name, lang, extra = {}) => ({ name, lang, localService: true, default: false, ...extra });

test("chooseVoice prefers a clear English voice and skips novelty voices", () => {
  const voices = [
    voice("Thomas", "fr-FR", { default: true }),
    voice("Albert", "en-US"),
    voice("Daniel", "en-GB"),
    voice("Samantha", "en-US"),
    voice("Zarvox", "en-US")
  ];
  assert.equal(chooseVoice(voices).name, "Samantha");
  assert.equal(chooseVoice([voice("Albert", "en-US"), voice("Daniel", "en-GB")]).name, "Daniel");
  assert.equal(chooseVoice([voice("Unknown", "en_US"), voice("Other", "en-AU")]).name, "Unknown", "Android-style en_US still counts as US English");
  assert.equal(chooseVoice([voice("Thomas", "fr-FR"), voice("Bad News", "en-US")]), null);
  assert.equal(chooseVoice(undefined), null);
});

function fakeWindow(voices = []) {
  const calls = [];
  const listeners = {};
  const timers = [];
  class Utterance {
    constructor(text) {
      this.text = text;
    }
  }
  const speechSynthesis = {
    getVoices: () => voices,
    addEventListener: (type, handler) => {
      listeners[type] = handler;
    },
    cancel: () => calls.push(["cancel"]),
    speak: (utterance) => calls.push(["speak", utterance])
  };
  const setTimeout = (handler) => timers.push(handler);
  return { win: { speechSynthesis, SpeechSynthesisUtterance: Utterance, setTimeout }, calls, listeners, voices, timers };
}

const fakeButton = () => {
  const classes = new Set();
  return { classes, classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) } };
};

test("speak cancels the previous word and reads the new one in English", () => {
  const { win, calls } = fakeWindow([voice("Samantha", "en-US")]);
  const speaker = createSpeaker(win);
  assert.equal(speaker.supported, true);
  const utterance = speaker.speak("Greatest Common Factor (GCF)");
  assert.deepEqual(calls.map(([name]) => name), ["cancel", "speak"]);
  assert.equal(utterance.text, "Greatest Common Factor");
  assert.equal(utterance.lang, "en-US");
  assert.equal(utterance.voice.name, "Samantha");
  assert.ok(utterance.rate < 1, "a little slower than normal speech");
});

test("voices that load later are used, and a speaking button is marked until it ends", () => {
  const { win, listeners, voices } = fakeWindow([]);
  const speaker = createSpeaker(win);
  voices.push(voice("Daniel", "en-GB"));
  listeners.voiceschanged();
  const button = fakeButton();
  const utterance = speaker.speak("abate", button);
  assert.equal(utterance.voice.name, "Daniel");
  assert.equal(utterance.lang, "en-GB");
  assert.ok(button.classes.has("is-speaking"));
  utterance.onend();
  assert.ok(!button.classes.has("is-speaking"));
});

test("clicking again: the interrupted word's late end event leaves the new word marked", () => {
  const { win, timers } = fakeWindow([voice("Samantha", "en-US")]);
  const speaker = createSpeaker(win);
  const button = fakeButton();
  const first = speaker.speak("abate", button);
  const second = speaker.speak("abate", button);
  first.onerror();
  assert.ok(button.classes.has("is-speaking"), "still reading the second time");
  second.onend();
  assert.ok(!button.classes.has("is-speaking"));
  const other = fakeButton();
  speaker.speak("wane", other);
  timers.at(-1)();
  assert.ok(!other.classes.has("is-speaking"), "cleared even if the end event never comes");
});

test("without speech synthesis or audio nothing is spoken", () => {
  const speaker = createSpeaker({});
  assert.equal(speaker.supported, false);
  assert.equal(speaker.speak("abate"), null);
});

test("clipSlug names a word's recording; clipUrl finds it", () => {
  assert.equal(clipSlug("Least Common Denominator (LCD)"), "least-common-denominator");
  assert.equal(clipSlug("Cliché"), "cliche");
  assert.equal(clipSlug("Author’s purpose"), "author-s-purpose");
  assert.equal(clipSlug("A.M. and P.M."), "a-m-and-p-m");
  assert.equal(clipSlug("π"), "", "nothing to record");
  assert.equal(clipUrl("abate", new URL("https://example.test/assets/audio/af_heart/"), "abc123"), "https://example.test/assets/audio/af_heart/abate.mp3?r=abc123");
});

test("chooseVoice prefers downloaded premium, enhanced and natural voices over compact ones", () => {
  const compact = voice("Samantha", "en-US", { voiceURI: "com.apple.voice.compact.en-US.Samantha" });
  assert.equal(chooseVoice([compact, voice("Ava (Premium)", "en-US")]).name, "Ava (Premium)");
  assert.equal(chooseVoice([compact, voice("Samantha", "en-US", { voiceURI: "com.apple.voice.enhanced.en-US.Samantha" })]).voiceURI, "com.apple.voice.enhanced.en-US.Samantha");
  const zira = voice("Microsoft Zira - English (United States)", "en-US");
  const aria = voice("Microsoft Aria Online (Natural) - English (United States)", "en-US", { localService: false });
  assert.equal(chooseVoice([zira, aria]).name, aria.name);
});

function fakeAudio({ canPlay = "maybe", rejectPlay = false } = {}) {
  const played = [];
  class Audio {
    constructor(src = "") {
      this.src = src;
      this.paused = true;
      this.listeners = {};
    }
    canPlayType(type) {
      return type === "audio/mpeg" ? canPlay : "";
    }
    addEventListener(type, handler) {
      (this.listeners[type] ??= []).push(handler);
    }
    emit(type) {
      for (const handler of this.listeners[type] ?? []) handler();
    }
    play() {
      this.paused = false;
      played.push(this);
      return rejectPlay ? Promise.reject(new Error("NotAllowedError")) : Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
  }
  return { Audio, played };
}

const clipOptions = (...slugs) => ({ clips: new Set(slugs), urlFor: (slug) => `clips/${slug}.mp3` });

test("a recorded word plays its clip instead of synthesized speech; other words are synthesized", () => {
  const { win, calls } = fakeWindow([voice("Samantha", "en-US")]);
  const { Audio, played } = fakeAudio();
  win.Audio = Audio;
  const speaker = createSpeaker(win, clipOptions("least-common-denominator"));
  const button = fakeButton();
  const audio = speaker.speak("Least Common Denominator (LCD)", button);
  assert.equal(audio.src, "clips/least-common-denominator.mp3");
  assert.deepEqual(played, [audio]);
  assert.ok(!calls.some(([name]) => name === "speak"), "no synthesized speech");
  assert.ok(button.classes.has("is-speaking"));
  audio.emit("ended");
  assert.ok(!button.classes.has("is-speaking"));
  assert.equal(speaker.speak("wane").text, "wane", "a word without a clip is synthesized");
});

test("a clip that fails to load or play is read by speech synthesis instead, once", async () => {
  const { win, calls } = fakeWindow([voice("Samantha", "en-US")]);
  win.Audio = fakeAudio().Audio;
  const button = fakeButton();
  const audio = createSpeaker(win, clipOptions("abate")).speak("abate", button);
  audio.emit("error");
  audio.emit("error");
  const spoken = () => calls.filter(([name]) => name === "speak").map(([, utterance]) => utterance);
  assert.deepEqual(spoken().map((utterance) => utterance.text), ["abate"]);
  audio.emit("pause");
  assert.ok(button.classes.has("is-speaking"), "the failed clip no longer controls the mark");
  spoken()[0].onend();
  assert.ok(!button.classes.has("is-speaking"));

  win.Audio = fakeAudio({ rejectPlay: true }).Audio;
  createSpeaker(win, clipOptions("abate")).speak("abate");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(spoken().length, 2, "a refused play() falls back too");
});

test("clicking another word stops the clip, and the stopped clip's late pause event leaves the new word marked", () => {
  const { win, timers } = fakeWindow([voice("Samantha", "en-US")]);
  win.Audio = fakeAudio().Audio;
  const speaker = createSpeaker(win, clipOptions("abate", "wane"));
  const [first, second] = [fakeButton(), fakeButton()];
  const abate = speaker.speak("abate", first);
  const wane = speaker.speak("wane", second);
  assert.ok(abate.paused);
  assert.ok(!first.classes.has("is-speaking"));
  abate.emit("pause");
  assert.ok(second.classes.has("is-speaking"));
  wane.emit("ended");
  assert.ok(!second.classes.has("is-speaking"));
  const third = fakeButton();
  const stalled = speaker.speak("abate", third);
  timers.at(-1)();
  assert.ok(stalled.paused && !third.classes.has("is-speaking"), "a clip that never finishes loading is given up");
});

test("recorded clips alone are enough to show the speaker, unless the browser cannot play MP3", () => {
  const { Audio } = fakeAudio();
  assert.equal(createSpeaker({ Audio }, clipOptions("abate")).supported, true);
  assert.equal(createSpeaker({ Audio: fakeAudio({ canPlay: "" }).Audio }, clipOptions("abate")).supported, false);
  assert.equal(createSpeaker({ Audio }, clipOptions()).supported, false);
});
