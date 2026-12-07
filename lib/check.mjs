// The pipeline, in one place: extract terms -> route -> judge -> locate.
//
// Both the CLI (scripts/check-scene.mjs) and the regression runner
// (scripts/test-scenes.mjs) call this. If they each had their own copy, the
// tests would eventually pass against code the CLI no longer runs.

import { occurrences, judgeSpan, judgeThing } from "./lexicon.mjs";
import { findSpans, adjudicate, sceneHash, model } from "./model.mjs";
import { frameFor, FRAME_NOTE } from "./context.mjs";

export async function checkScene({ text, era, lex, cache, sceneFile, useModel = false, useOffline = false, onProgress = () => {} }) {
  const usages = [];
  // Spans the extractor called a person's own name. Only the model path fills
  // this. A span with no is_name — an older cached extraction — is not in here,
  // so missing data never silences anything.
  const name = new Set();
  // Names we declined to judge. See the 사람 branch below.
  const unjudged = [];
  let terms;

  if (useModel) {
    // Cached per (text + era): editing the draft re-runs extraction,
    // re-checking the same draft does not.
    const hash = sceneHash(text, era);
    let spans = cache.spans(hash);
    const fromCache = Boolean(spans);
    let unavailable = false;
    if (!spans) {
      const r = await findSpans(text, era, { sceneFile, useOffline });
      spans = r.spans;
      unavailable = Boolean(r.unavailable);
      if (r.usage) usages.push(["findSpans", r.usage]);
      // Only a real answer is worth keeping. See lib/cache.mjs.
      if (spans && !r.offline) cache.saveSpans(hash, spans, model("find"));
    }
    if (spans) {
      onProgress(`명사구 ${spans.length}개 ${fromCache ? "(캐시)" : useOffline ? "(고정값)" : `(${model("find")})`}`);
      // The model's spans PLUS what the lexicon already knows in this region.
      // The union is free — lexicon terms resolve locally and never reach the
      // model — and without it a word the extraction happened to miss would go
      // unchecked, which would make --model weaker than no flag at all.
      terms = [...spans.map((s) => s.text), ...lex.termsIn(era.region)];
      for (const s of spans) if (s.category === "사람" && s.is_name) name.add(s.text);
    } else {
      onProgress(`고정값에 이 장면의 명사구가 없다 — 사전만으로 돈다${unavailable ? " (모델 경로 미검증)" : ""}`);
      terms = lex.termsIn(era.region);
    }
  } else {
    // Lexicon-only: every term we already know IN THIS REGION.
    terms = lex.termsIn(era.region);
  }
  terms = [...new Set(terms)];

  // Route each term: lexicon -> cache -> model. Only the last one costs anything.
  const judged = new Map();
  const needModel = [];
  for (const term of terms) {
    const local = judgeSpan(term, lex, era);
    if (local) { judged.set(term, local); continue; }

    // A person's own name that the people lexicon does not know. We say
    // nothing about it.
    //
    // The extractor hands back every proper name it sees, and most of them are
    // the cast: Mr. Bennet, Mrs. Long, Casca, Cinna — characters, or the play's
    // own speaker headings. There is no date to find for them, so they fell
    // through to the judge, which is asked "when did this OBJECT reach this
    // region" and is told in its own prompt not to handle real people. What
    // came back was 모름 on correct prose, and once 그때 없다 on 성삼문 — a man
    // standing in the scene.
    //
    // A name is only evidence when someone has checked it, which is what the
    // people rows in data/overrides.json are for (and why they are curated by
    // hand: the measured finding in the README is that Korean names collide
    // badly in Wikidata). So an unknown name is reported as not judged rather
    // than underlined. The cost is real — a person anachronism nobody has
    // curated now passes unmarked — but it was never truly caught before: a
    // guessed 모름 on a name is indistinguishable from the noise around it.
    //
    // ONLY names. 궁녀, 상궁, 세자빈, 학사 are 사람 to the extractor too, and
    // a rank or office is exactly the kind of word that dates a scene (순사 in
    // 1441 would be an error worth catching). Those keep going to the judge,
    // which has a rule for them: a native office is 0, not null.
    if (name.has(term)) { unjudged.push(term); continue; }

    const cached = cache.term(era.region, term);
    if (cached) {
      judged.set(term, {
        ...judgeThing({ ...cached, region: era.region }, era),
        kind: "thing", category: cached.category, origin: "cache",
        source: `${cached.model} (캐시)`, entry: cached,
      });
      continue;
    }
    if (useModel) needModel.push(term);
  }

  if (needModel.length) {
    onProgress(`사전에 없는 낱말 ${needModel.length}개 조회: ${needModel.join(", ")}`);
    const r = await adjudicate(needModel, era, { useOffline });
    if (r.usage) usages.push(["adjudicate", r.usage]);
    for (const t of r.terms) {
      if (!r.offline) cache.saveTerm(era.region, t, model("judge"));
      judged.set(t.term, {
        ...judgeThing({ ...t, region: era.region }, era),
        kind: "thing", category: t.category, origin: "model",
        source: `${r.offline ? "offline-fixture" : model("judge")} · confidence ${t.confidence}`,
        entry: t,
      });
    }
  }

  // Locate every occurrence ourselves. The model is never trusted with offsets.
  //
  // `term` is the text as written, which is what gets underlined; `listed` is
  // the lexicon term it was found through when the two differ — searching for
  // 고추 lands on 고춧가루. The lexicon term and the model's span can both reach
  // the same stretch of text, so one span yields one finding, and the one whose
  // term is literally what the page says wins.
  const at = new Map();
  for (const [term, j] of judged) {
    for (const h of occurrences(text, term)) {
      const surface = text.slice(h.start, h.end);
      const f = { ...h, term: surface, listed: surface === term ? undefined : term, ...j };
      const spot = `${h.start}:${h.end}`;
      const held = at.get(spot);
      if (!held || (held.listed && !f.listed)) at.set(spot, f);
    }
  }
  // Two aliases of one entry can land on nested spans — "ballpoint pen" and
  // "ballpoint" are both 볼펜 — and so can a term and the compound that holds
  // it. One stretch of text gets one underline: the widest.
  // A curated date outranks a wider span. The model's span "nylon gown" covers
  // the lexicon's "nylon", and keeping the longer underline threw away the 1935
  // we had on file and kept the judge's 모름 — the same mistake as letting the
  // lexicon answer under --holdout, in the other direction.
  const rank = (f) => (f.origin === "lexicon" ? 0 : f.origin === "cache" ? 1 : 2);
  const all = [...at.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  const beats = (o, f) => rank(o) !== rank(f)
    ? rank(o) < rank(f)
    : o.end - o.start > f.end - f.start;
  const findings = all.filter((f, i) =>
    !all.some((o, j) => j !== i && o.start < f.end && f.start < o.end
      && (beats(o, f) || (rank(o) === rank(f) && o.end - o.start === f.end - f.start && j < i))));

  // Last: read the sentence each underline sits in. 「장차 단종 대왕이 되실 아기」
  // is correct prose about a later name, and a red ✕ on it says the tool cannot
  // read. The verdict drops to 모름 and keeps the date it was built on; the word
  // is never un-underlined. lib/context.mjs says why it demotes and does not
  // delete. Costs nothing and runs on the few spans that would be shown.
  const framed = findings.map((f) => {
    if (!isFlagVerdict(f.verdict)) return f;
    const hit = frameFor(text, f);
    if (!hit) return f;
    return {
      ...f,
      verdict: "모름",
      frame: hit.kind,
      cue: hit.cue,
      was: f.verdict,
      근거: `문장이 「${hit.cue}」로 ${FRAME_NOTE[hit.kind]}. ${f.근거 ?? ""}`.trim(),
    };
  });
  return { findings: framed, usages, unjudged };
}

// The two verdicts that put an underline on the page. 모름 is one of them: the
// writer is shown the word and decides. ok and 적합 leave the text bare.
export const isFlagVerdict = (v) => v === "그때 없다" || v === "모름";
export const isFlag = (f) => isFlagVerdict(f.verdict);
