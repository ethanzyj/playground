#!/usr/bin/env python3
"""Record a pronunciation clip for every glossary headword.

The clips are spoken by Kokoro-82M (https://huggingface.co/hexgrad/Kokoro-82M), an open-weight
text-to-speech model released under the Apache-2.0 licence, in its warm American voice af_heart.
Each clip is trimmed, given short fades and an even, moderate loudness, and saved as a small mono
MP3 in assets/audio/af_heart/<slug>.mp3. The script then rewrites assets/audio-clips.mjs, the list
of recorded words that assets/speech.mjs plays; any other word is read by the browser's speech synthesis.

Setup (Python 3.10 to 3.12; the first run downloads the model, about 330 MB):
    python3.12 -m venv /tmp/tts-venv
    /tmp/tts-venv/bin/pip install "kokoro>=0.9.4" lameenc faster-whisper
    /tmp/tts-venv/bin/python -m spacy download en_core_web_sm

Usage, from isee-prep/:
    /tmp/tts-venv/bin/python scripts/generate-audio.py               # record words that have no clip yet
    /tmp/tts-venv/bin/python scripts/generate-audio.py --force       # re-record every word
    /tmp/tts-venv/bin/python scripts/generate-audio.py --only abate,content
    /tmp/tts-venv/bin/python scripts/generate-audio.py --check       # then transcribe each clip with Whisper and list mismatches
"""

import argparse
import difflib
import hashlib
import json
import re
import subprocess
import zlib
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
VOICE = "af_heart"
SPEED = 0.9  # a little slower than conversation, like a dictionary
SAMPLE_RATE = 24000  # Kokoro's output rate
BITRATE = 48  # kbit/s mono MP3: about 6 KB per word
OUT_DIR = ROOT / "assets" / "audio" / VOICE
MANIFEST = ROOT / "assets" / "audio-clips.mjs"

# Where the part of speech changes the sound ("content": adj. kən-TENT, n. KON-tent), the glossary's
# part of speech picks the dictionary variant; a bare word gives the tagger nothing to go on.
POS_KEYS = {"adj.": "ADJ", "adv.": "ADV", "n.": "NOUN", "v.": "VERB"}

# Hand-written phonemes (Kokoro/misaki notation) for words the model's dictionary gets wrong, by slug.
PHONEMES = {}

# Per-word settings for words the defaults garble, found with --check: "speed", "style" (use the voice's
# style vector for an utterance of that many phonemes), "end" (the closing punctuation) and "carrier" (say
# the word at the end of this short lead-in and keep only the word), by slug.
VARIANTS = {
    "abet": {"speed": 1.0}, "acquiesce": {"speed": 0.8, "style": 25}, "akin": {"speed": 1.0, "style": 25},
    "arid": {"style": 25}, "awry": {"style": 25}, "balmy": {"speed": 1.0},
    "bisect": {"style": 25, "end": "!"}, "cease": {"carrier": "Next word:"}, "chastise": {"carrier": "Next word:"},
    "cherish": {"speed": 1.0}, "cite": {"speed": 1.0},
    "condone": {"speed": 1.0}, "cope": {"end": "!"}, "cube": {"speed": 1.0}, "cynic": {"speed": 1.0},
    "dismal": {"speed": 1.0}, "docile": {"style": 25}, "eerie": {"speed": 1.0}, "egregious": {"speed": 1.0},
    "epoch": {"speed": 1.0}, "essay": {"carrier": "Now say:"}, "erode": {"speed": 1.0}, "face": {"style": 25}, "fact": {"style": 25},
    "ferret": {"speed": 1.0}, "fierce": {"speed": 1.0}, "flaw": {"carrier": "Next word:"},
    "forfeit": {"speed": 1.0}, "foster": {"speed": 1.0}, "hook": {"carrier": "Next word:"},
    "huddle": {"speed": 1.0}, "legal": {"speed": 1.1}, "lethal": {"speed": 1.0}, "loath": {"speed": 1.0}, "loll": {"carrier": "Now say:", "style": 40},
    "loathe": {"speed": 1.0, "style": 25}, "lucid": {"speed": 1.0}, "lure": {"style": 25, "end": "!"},
    "merge": {"speed": 1.0}, "mischief": {"style": 25}, "mood": {"style": 25},
    "mull": {"carrier": "Now say:", "style": 25, "end": "!"},
    "net": {"speed": 1.0, "style": 25}, "niche": {"speed": 1.0, "style": 12}, "per": {"carrier": "Spell it:"},
    "pique": {"carrier": "Next word:"}, "pluck": {"speed": 1.0},
    "quarrel": {"speed": 0.8}, "range": {"speed": 1.0}, "ratio": {"speed": 1.0}, "rescind": {"style": 12},
    "rival": {"speed": 1.0}, "sage": {"style": 25}, "scarce": {"speed": 1.0, "style": 25},
    "shirk": {"speed": 1.0}, "shrewd": {"speed": 1.0}, "siege": {"style": 25}, "solace": {"speed": 1.0},
    "solemn": {"speed": 1.0}, "solve": {"speed": 1.0}, "source": {"style": 25},
    "sparse": {"speed": 1.0, "style": 25}, "spurious": {"style": 25}, "spurt": {"speed": 1.0},
    "stodgy": {"speed": 1.0}, "succinct": {"speed": 1.0}, "sullen": {"speed": 1.0},
    "supplant": {"speed": 1.0}, "surpass": {"speed": 1.0}, "sycophant": {"speed": 1.0},
    "treaty": {"speed": 1.0}, "vie": {"carrier": "Spell it:"}, "wage": {"carrier": "Next word:"},
}

# Words to leave to the browser's speech synthesis, for one that no setting makes clear. None at present:
# "essay", "loll" and "mull" needed the lead-in "Now say:" (Whisper heard "assay", "LAL" and "mall" before), and
# "per" and "vie" the lead-in "Spell it:".
SKIP = set()

FRAME = 600  # samples per duration frame of the model's predicted phoneme lengths


def load_words():
    command = ["node", str(ROOT / "scripts" / "audio-words.mjs")]
    return json.loads(subprocess.run(command, check=True, capture_output=True, text=True).stdout)


def phonemes_for(g2p, word):
    if word["slug"] in PHONEMES:
        return PHONEMES[word["slug"]]
    text, pos = word["text"], word["pos"]
    lexicon = g2p.lexicon
    variants = lexicon.golds.get(text.lower(), lexicon.silvers.get(text.lower()))
    key = POS_KEYS.get(pos.split("/")[0].strip())
    if isinstance(variants, dict) and key:
        chosen = variants.get(key, variants["DEFAULT"])
        # The same flap and glottal-stop spelling the phonemizer gives this model version.
        if g2p.version != "2.0":
            chosen = chosen.replace("ɾ", "T").replace("ʔ", "t")
        return f"{chosen}."
    # A full stop gives the word the falling tone of a finished statement.
    phonemes, _ = g2p(text if re.search(r"[.!?]$", text) else f"{text}.")
    # A word said on its own carries a main stress; the phonemizer gives "of" and "per" only a secondary one.
    return phonemes if "ˈ" in phonemes else phonemes.replace("ˌ", "ˈ", 1)


def synthesize(pipeline, phonemes, slug):
    import torch

    variant = VARIANTS.get(slug, {})
    if "end" in variant:
        phonemes = phonemes.rstrip(".!?") + variant["end"]
    lead = pipeline.g2p(variant["carrier"])[0] if "carrier" in variant else ""
    utterance = f"{lead} {phonemes}" if lead else phonemes
    # Kokoro picks the voice's style vector by the length of the utterance, as KPipeline.infer does.
    pack = pipeline.load_voice(VOICE)
    style = pack[min(variant.get("style", len(utterance)), len(pack)) - 1]
    # A fixed seed per word makes re-recording reproducible.
    torch.manual_seed(zlib.crc32(slug.encode()))
    output = pipeline.model(utterance, style, variant.get("speed", SPEED), return_output=True)
    audio = output.audio.numpy()
    if lead:
        # The predicted lengths follow a start token; the lead-in's closing mark and the space after it are the
        # pause before the word. Cut at the quietest 5 ms of that pause.
        frames = output.pred_dur.numpy().astype(int)
        onset = FRAME * int(frames[: len(lead) + 2].sum())
        gap = audio[onset - FRAME * int(frames[len(lead)] + frames[len(lead) + 1]) : onset].astype(np.float64)
        window = SAMPLE_RATE // 200
        if len(gap) > window:
            quietest = int(np.argmin(np.convolve(gap**2, np.ones(window), "valid"))) + window // 2
            audio = audio[onset - len(gap) + quietest :]
        else:
            audio = audio[onset - len(gap) :]
    return audio


def polish(audio):
    """Trim the silence, even out the loudness and fade the ends."""
    frame = SAMPLE_RATE // 100
    count = len(audio) // frame
    rms = np.sqrt(np.mean(audio[: count * frame].reshape(count, frame).astype(np.float64) ** 2, axis=1)) + 1e-12
    sound = np.flatnonzero(rms > rms.max() * 10 ** (-45 / 20))
    start = max(0, sound[0] * frame - int(0.03 * SAMPLE_RATE))
    end = min(len(audio), (sound[-1] + 1) * frame + int(0.12 * SAMPLE_RATE))
    clip = audio[start:end].astype(np.float64)
    # Speech at about -20 dBFS RMS, with peaks no higher than -3 dBFS: clear but never loud.
    speech = rms[rms > rms.max() * 10 ** (-30 / 20)]
    gain = min(10 ** (-20 / 20) / np.sqrt(np.mean(speech**2)), 10 ** (-3 / 20) / np.abs(clip).max())
    clip *= gain
    fade_in, fade_out = int(0.01 * SAMPLE_RATE), int(0.04 * SAMPLE_RATE)
    clip[:fade_in] *= np.sin(np.linspace(0, np.pi / 2, fade_in)) ** 2
    clip[-fade_out:] *= np.cos(np.linspace(0, np.pi / 2, fade_out)) ** 2
    return clip


def to_mp3(clip):
    import lameenc

    encoder = lameenc.Encoder()
    encoder.set_bit_rate(BITRATE)
    encoder.set_in_sample_rate(SAMPLE_RATE)
    encoder.set_channels(1)
    encoder.set_quality(2)
    pcm = (np.clip(clip, -1, 1) * 32767).round().astype("<i2").tobytes()
    return bytes(encoder.encode(pcm) + encoder.flush())


def write_manifest(slugs):
    digest = hashlib.sha1()
    for slug in slugs:
        digest.update(slug.encode())
        digest.update((OUT_DIR / f"{slug}.mp3").read_bytes())
    listing = "".join(f'  "{slug}",\n' for slug in slugs).rstrip(",\n")
    MANIFEST.write_text(
        "// Generated by scripts/generate-audio.py; do not edit by hand.\n"
        "// Recorded pronunciations: assets/audio/<CLIP_VOICE>/<slug>.mp3, spoken by Kokoro-82M (Apache-2.0).\n"
        f'export const CLIP_VOICE = "{VOICE}";\n'
        f'export const CLIP_REVISION = "{digest.hexdigest()[:10]}";\n'
        f"export const CLIP_SLUGS = new Set([\n{listing}\n]);\n"
    )


def decode(path):
    """The MP3 as 16 kHz mono samples, the input Whisper expects."""
    import av

    resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
    with av.open(str(path)) as container:
        frames = [part for frame in container.decode(audio=0) for part in resampler.resample(frame)]
    frames += resampler.resample(None)
    return np.concatenate([frame.to_ndarray().reshape(-1) for frame in frames])


def transcribe(model, audio):
    """What Whisper hears in a clip of 16 kHz samples."""
    # Whisper often mishears a lone word that starts right at the edge of the recording. In a test, half a
    # second of silence on each side kept all 60 sampled passing clips passing and cleared 15 of 90 flagged ones.
    pause = np.zeros(8000, dtype=np.float32)  # 0.5 s at 16 kHz
    audio = np.concatenate([pause, audio.astype(np.float32), pause])
    segments, _ = model.transcribe(audio, language="en", beam_size=5, condition_on_previous_text=False, without_timestamps=True)
    return " ".join(segment.text.strip() for segment in segments).strip()


def judge(g2p, word, heard):
    """Whether a transcript is the word: close to it in spelling (0.85) or in sound (0.75)."""
    letters = lambda text: re.sub(r"[^a-z]", "", text.lower())
    # Sounds are compared without stress and punctuation, and with the cot-caught merger of much of American
    # English: the voice may say "awe" or "dawdle" with the vowel of "ah" or "doll", and Whisper then writes
    # "Ah." or "Dottle." The merger leaves the vowel before r alone ("for" is not "far").
    sounds = lambda phonemes: re.sub(r"ɔ(?!ɹ)", "ɑ", re.sub(r"[ˈˌ.,!?;:'\"\s-]", "", phonemes))
    spelled = difflib.SequenceMatcher(None, letters(word["text"]), letters(heard)).ratio()
    # In lower case and without the dots of an initialism, so that "P.E.A.K." or "LAL" is read as a word.
    said = g2p(re.sub(r"(?<=[a-z])\.(?=[a-z])", "", heard.lower()))[0] if letters(heard) else ""
    sounded = difflib.SequenceMatcher(None, sounds(phonemes_for(g2p, word)), sounds(said)).ratio()
    return {"ok": spelled >= 0.85 or sounded >= 0.75, "heard": heard, "spelled": round(spelled, 2), "sounded": round(sounded, 2)}


def check(words, g2p):
    """Transcribe the words' clips with Whisper and list the ones that do not sound like their word."""
    from faster_whisper import WhisperModel

    model = WhisperModel("small.en", device="cpu", compute_type="int8")
    recorded = [word for word in words if (OUT_DIR / f"{word['slug']}.mp3").exists()]
    problems = []
    for index, word in enumerate(recorded, 1):
        verdict = judge(g2p, word, transcribe(model, decode(OUT_DIR / f"{word['slug']}.mp3")))
        if not verdict["ok"]:
            problems.append({"slug": word["slug"], "text": word["text"], **{key: verdict[key] for key in ("heard", "spelled", "sounded")}})
        if index % 200 == 0:
            print(f"  checked {index}/{len(recorded)}", flush=True)
    print(f"Whisper check: {len(problems)} of {len(recorded)} clips did not match their word.")
    for problem in problems:
        print("  " + json.dumps(problem, ensure_ascii=False))
    return problems


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--force", action="store_true", help="re-record every word")
    parser.add_argument("--only", default="", help="comma-separated slugs to (re-)record")
    parser.add_argument("--check", action="store_true", help="transcribe the clips with Whisper afterwards")
    args = parser.parse_args()

    from kokoro import KPipeline

    words = load_words()
    known = {word["slug"] for word in words}
    only = {slug.strip() for slug in args.only.split(",") if slug.strip()}
    unknown = (only | set(PHONEMES) | set(VARIANTS) | SKIP) - known
    if unknown:
        raise SystemExit(f"Not glossary headwords: {', '.join(sorted(unknown))}")
    pipeline = KPipeline(lang_code="a", repo_id="hexgrad/Kokoro-82M", device="cpu")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if only:
        todo = [word for word in words if word["slug"] in only]
    else:
        todo = [word for word in words if args.force or not (OUT_DIR / f"{word['slug']}.mp3").exists()]
    todo = [word for word in todo if word["slug"] not in SKIP]
    for index, word in enumerate(todo, 1):
        phonemes = phonemes_for(pipeline.g2p, word)
        (OUT_DIR / f"{word['slug']}.mp3").write_bytes(to_mp3(polish(synthesize(pipeline, phonemes, word["slug"]))))
        if index % 100 == 0 or index == len(todo):
            print(f"  recorded {index}/{len(todo)}", flush=True)

    for path in sorted(OUT_DIR.glob("*.mp3")):
        if path.stem not in known or path.stem in SKIP:
            path.unlink()
            print(f"  removed {path.name}: " + ("listed in SKIP" if path.stem in SKIP else "no longer a glossary headword"))
    recorded = sorted(path.stem for path in OUT_DIR.glob("*.mp3"))
    write_manifest(recorded)
    size = sum((OUT_DIR / f"{slug}.mp3").stat().st_size for slug in recorded)
    print(f"{len(recorded)} of {len(words)} headwords recorded ({size / 1e6:.1f} MB); wrote {MANIFEST.relative_to(ROOT)}.")
    if args.check:
        check([word for word in words if not only or word["slug"] in only], pipeline.g2p)


if __name__ == "__main__":
    main()
