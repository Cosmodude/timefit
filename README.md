# Timefit

Timefit reads a draft of historical fiction and underlines the words that could not have been there yet — with a date and a source for each.

A novelist writing a palace scene set in 1441 reaches for 고춧가루, and nobody catches it until the book is printed. Timefit catches it in the draft.

![The Timefit demo](marketing/timefit-demo.gif)

The whole 57-second demo, looping. Every verdict, date, citation and number in it is real output — nothing is mocked up for the camera. The 1441 scene is 이광수's 『단종애사』 and the 1202 scene is Shakespeare's *King John*; the 1916 trench scene was written for this project. [Same thing as an mp4, at 1920×1080 →](https://github.com/Cosmodude/timefit/releases/download/v0.1.0/timefit-demo.mp4)

*[한국어 개발 문서 →](README.ko.md)*

---

## What it marks

Three verdicts, and silence for everything else:

| Verdict | Meaning | Shown as |
| --- | --- | --- |
| **그때 없다** · not then | The thing had not reached that place by that year | Red wavy underline |
| **모름** · unsure | Nobody knows when it got there, so no claim is made | Amber dotted underline |
| **적합** · fits | Dated, and it belongs in the scene | Green, on request |

In the demo's 1441 Gyeongbokgung scene, 61 nouns are era-sensitive, one is wrong, and the other 60 are left alone.

## The one design decision

**The model is never asked for a verdict.** It is asked two things: which noun phrases in this draft are era-sensitive, and what date each one carries. The comparison against the scene's year and region happens in code, so every underline traces to a date and a source rather than to a model's opinion.

Why that matters, measured over 17 scenes carrying planted anachronisms:

| Run | Errors left in the manuscript | Never underlined | Cost |
| --- | --- | --- | --- |
| Lexicon + model | **0** | 0 | $0.0134 |
| Model alone (`--holdout`) | **16** | 8 | $0.0034 |

Same model, same extracted spans. The holdout run only hides the lexicon's entries for the planted terms. Left to date those words itself, the model quietly rules 16 of them acceptable — and those are the ones that stay in the book.

## How a word gets judged

1. **Extract** — the model returns every era-sensitive noun phrase, each with a category and an `is_name` flag separating a person's own name from a rank or office.
2. **Look it up** — the lexicon answers first: 104 things and 9 people, from hand-written overrides, candidate terms and Wikidata. `available_from` is per region. `0` means native and always there; `null` means foreign with an unknown arrival, which becomes 모름, not a guess.
3. **Ask the model for the rest** — only for words the lexicon does not know, and only for a date. Answers are cached; overlapping spans resolve lexicon over cache over model.
4. **Read the sentence** — framing cues (장차, 뒷날, 지금부터, *would later become*) demote 그때 없다 to 모름. They never delete the underline: a missed error ends up in print, a demoted one is still on the writer's screen.

Two cases drove most of this. A thing can exist, be destroyed and be rebuilt — 내불당 stood until 1433 and again from 1448 — so entries carry `absent_between` ranges, not a single start date. And a name the people lexicon does not know comes back explicitly *not judged*, with no underline, after an early version flagged 성삼문 as an anachronism in a scene he was standing in.

Timefit only ever checks a lower bound: *had this arrived by year Y in region R.* It never asks whether something was still around, which is why a scene set in 2187 lets a 화승총 pass without comment.

## Running it

```bash
npm install
npm run lexicon          # build data/lexicon.json
npm test                 # 109 assertions, offline, free
npm run check -- 1911-yeniseisk
npm run app              # the macOS desktop app
```

Without credentials, `--model` falls back to a fixture, so nothing in the repo requires a key to run. With one, spending is capped at $5 by default — enforced before any client is constructed, and calls whose model has no published price are charged at a pessimistic estimate rather than counted as free.

| Flag | Effect |
| --- | --- |
| *(none)* | Lexicon only. No model. Instant, free, offline |
| `--model` | The model extracts spans and dates only what the lexicon does not know |
| `--offline` | Runs on `data/fixtures/offline.json`, no credentials |
| `--all` | Show the items that passed, too |
| `--year` `--place` `--region` | Override the scene manifest |

## Tests

All 140 assertions run offline, with no credentials, and spend nothing.

| Suite | Assertions | What it pins down |
| --- | --- | --- |
| `test-compounds` | 30 | Korean compounds reach the lexicon. 사이시옷 turns 고추 into 고춧가루 — a different character — and the old lookup saw neither |
| `test-gaps` | 16 | Things destroyed and rebuilt. Inside 내불당's 1433–1448 gap the verdict is 그때 없다; outside it, never |
| `test-context` | 25 | The sentence gate demotes on a framing cue and never removes an underline |
| `test-names` | 12 | Only names the people lexicon knows get judged; the rest return *not judged* |
| `test-budget` | 24 | The spend ceiling, including the charge booked against unpriced models |
| `test-scenes` | 2 scenes | End-to-end regression, lexicon only, deterministic |
| `test-providers` | 31 | Three vendors' wire format against a local stub: endpoint, schema translation, reasoning effort per job, which half of the prompt is cacheable, and that disagreeing token counts mean the same thing |

```bash
npm test                 # the first six
npm run test:providers   # the last one
npm run bench            # 17 scenes through the model path — $0.0034 a run
```

## Layout

```
lib/         extraction, lexicon, judging, provider routing, the sentence gate
src/         React UI (editor, sidebar, i18n)
server/      local HTTP API
scripts/     CLI entry points, lexicon build, tests, benchmark
data/        lexicon, scenes, expected results, fixtures
marketing/   the demo reel — canvas renderer, GIF encoder, rendered video
```

Providers: Anthropic, OpenAI and Gemini directly; DeepSeek, GLM, Qwen, Kimi, Ling and Solar through OpenRouter.

## Reproducing the demo

```bash
npm run reel             # redraws marketing/timefit-demo.mp4
npm run reel:gif         # redraws marketing/timefit-demo.gif
```

Both come from the same timeline in `marketing/reel-canvas.html`, drawn frame by frame into a `<canvas>`. The mp4 is encoded by Chromium's `MediaRecorder` inside Electron — no ffmpeg, and no screen-recording permission, since nothing outside the window is captured. The GIF goes through `marketing/gif.cjs`, a small encoder written for this repo: a 255-colour palette picked by popularity, each frame diffed against the last so only the box that moved is stored, then LZW. That is what gets 57 seconds of 720×405 into under a megabyte, which is what makes it playable on this page.

Either way the window has to stay visible while it runs; Chromium throttles timers in hidden windows.

---

Term project for 인공지능과 스토리 생성의 이해 (M3500.009200), Seoul National University.
