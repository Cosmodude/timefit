#!/usr/bin/env node
// Which model should Timefit use? Measured on Timefit's own scenes.
//
// Public benchmarks do not answer this. KMMLU has no Korean-history split, and
// SimpleQA-style scores mix self-reports at different reasoning settings. More
// to the point, none of them measures the thing this tool lives or dies by:
// whether a model says "I don't know" instead of inventing a year. A model that
// answers everything confidently scores well on a QA benchmark and underlines
// correct prose here.
//
// So: five scenes, with planted anachronisms and control words that must pass,
// in data/expected/. The first number is the one that decides:
//
//   안 보임     planted error left unmarked         (the worst failure)
//   놓침        of those, never flagged at all
//   느슨        underlined, but as 모름 not 그때 없다
//   거짓 양성   flagged a control word
//   사전 밖     flagged a word on neither list      (invented noise)
//
// 안 보임 counts a term the writer never sees: not flagged, or judged ok. 모름
// is NOT in it — the word is underlined and the writer decides, which is the
// whole design. A false positive costs the writer a glance; an error left
// unmarked ships in the book. Ranking noise above misses is what made a cheap
// judge look usable once, and it was wrong.
//
// plus the cost, and how often the judge admitted it did not know. A judge that
// says null for everything is useless; one that never says null is guessing.
//
//   npm run bench                                   # the configured models
//   npm run bench -- --judge claude-haiku-5-5       # try a cheaper judge
//   npm run bench -- --find claude-haiku-5-5 --judge claude-opus-5-5
//   npm run bench -- --offline                      # plumbing only, no spend
//   npm run bench -- --table                        # compare past runs
//
// Each pair gets its own cache, under data/bench/. Sharing one would be fatal:
// term dates are cached by region+term with no model in the key, so the second
// model would read the first one's answers and score identically to it.

import { readFile, mkdir, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadLexicon, indexLexicon, baseForms, judgeSpan } from "../lib/lexicon.mjs";
import { openCache } from "../lib/cache.mjs";
import { checkScene, isFlag, isFlagVerdict } from "../lib/check.mjs";
import {
  hasCredentials, missingCredentials, model, setModel, costOf, useSavedKey, PRICE,
  loadRemotePrices, providerOf,
} from "../lib/model.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const val = (n) => { const i = argv.indexOf(`--${n}`); return i === -1 ? null : argv[i + 1]; };

const RESULTS = join(ROOT, "data/bench/results.json");
const load = () => (existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, "utf8")) : []);

// --- --table: just print what has been measured so far ----------------------
if (flag("table")) {
  const runs = load();
  if (!runs.length) { console.log("\n  아직 측정한 것이 없다. npm run bench 로 하나 돌려라.\n"); process.exit(0); }
  const n = (x, w) => String(x ?? "-").padStart(w);
  // Sorted by 안 보임, then cost. Older rows have no 안 보임 recorded; they are
  // ranked by 놓침 alone and marked, rather than silently compared as if the
  // two numbers were the same thing.
  const blind = (r) => r.invisible ?? r.missed;
  console.log(`\n  find / judge${" ".repeat(46)}안보임  놓침  느슨  거짓  밖   null%   비용`);
  console.log(`  ${"-".repeat(106)}`);
  for (const r of runs.sort((a, b) => blind(a) - blind(b) || (a.cost ?? Infinity) - (b.cost ?? Infinity))) {
    const pair = (r.find === r.judge ? r.judge : `${r.find} / ${r.judge}`)
      // 어느 장면인지 적는다. 「[1장면]」만으로는 같은 모델의 줄들을 구별할 수 없다.
      + (r.scope && r.scope !== "all" ? `  [${r.scope}]` : "")
      + (r.holdout ? "  [감춤]" : "")
      + (r.invisible == null ? "  [구]" : "");
    console.log(`  ${pair.padEnd(62)}${n(blind(r), 4)}${n(r.missed, 6)}${n(r.soft, 6)}${n(r.falsePos, 6)}${n(r.unlisted, 5)}${n(r.nullRate, 7)}  ${r.cost === null ? "  미확인" : `$${r.cost.toFixed(4)}`}`);
  }
  console.log(`\n  안 보임이 0 이 아니면 값이 싸도 쓸 수 없다. 오류는 책에 남고, 오탐은 한 번 보면 끝난다.`);
  console.log(`  [구] 는 안 보임을 따로 세기 전에 기록된 줄이다 — 놓침만으로 줄 세웠다.\n`);
  process.exit(0);
}

// --- set up the pair --------------------------------------------------------
// The order of these five lines matters, and getting it wrong wastes a whole
// paid run.
//
// --find/--judge come first: setModel pins the choice, and a pinned choice is
// one useSavedKey must not overrule. Then the key, because useSavedKey is the
// only thing that knows where the run is really going — with nothing pinned it
// follows the key the writer actually has and repoints the model to that
// provider's default, so an unflagged run leaves as claude-opus-5-5 and
// arrives at OpenRouter as anthropic/claude-haiku-5.5.
//
// FIND and JUDGE are read LAST, after both. They name the row in results.json,
// the cache file, and the model whose published price is fetched. Reading them
// before the key made all three describe a model that was never called: a
// 감춤 row labelled claude-opus-5-5 that had in fact run on haiku, its answers
// cached under the wrong name, and its cost left blank — which also hid the
// run from the budget ceiling, since an unpriced call adds $0 to the ledger.
const useOffline = flag("offline");
if (val("find")) setModel(val("find"), "find");
if (val("judge")) setModel(val("judge"), "judge");
if (!useOffline) useSavedKey();
const FIND = model("find");
const JUDGE = model("judge");

// --- --models: check ids before spending anything ---------------------------
// Two ways to waste a paid run on OpenRouter: a model id that does not exist,
// and one that exists but only claims `response_format` rather than strict
// `structured_outputs`. With require_parameters on, the second kind is refused
// at routing time — which is correct, but better to know now, for free.
if (flag("models")) {
  const want = argv.filter((a) => a.includes("/"));
  let data;
  try {
    ({ data } = await fetch("https://openrouter.ai/api/v1/models").then((r) => r.json()));
  } catch {
    console.error("\n  OpenRouter 목록을 받아오지 못했다 (네트워크?).\n");
    process.exit(1);
  }
  const byId = new Map(data.map((m) => [m.id, m]));
  const judge = (m) => 2000 * Number(m.pricing.prompt) + 40000 * Number(m.pricing.completion);
  const ids = want.length ? want : [FIND, JUDGE].filter((m) => m.includes("/"));
  if (!ids.length) {
    console.log(`\n  확인할 슬래시 이름이 없다. 예: npm run bench -- --models upstage/solar-pro4\n`);
    process.exit(0);
  }
  console.log(`\n  목록 ${data.length}개 중에서 확인한다\n`);
  let bad = 0;
  for (const id of ids) {
    const m = byId.get(id);
    if (!m) {
      bad++;
      // A near-miss is usually a prefix or a version away; show what is close.
      const stem = id.split("/")[1]?.split(/[.\-]/)[0] ?? id;
      const near = [...byId.keys()].filter((k) => k.includes(stem)).slice(0, 4);
      console.log(`  없다    ${id}`);
      if (near.length) console.log(`          비슷한 것: ${near.join(", ")}`);
      continue;
    }
    const strict = (m.supported_parameters ?? []).includes("structured_outputs");
    if (!strict) bad++;
    console.log(`  ${strict ? "쓸 수 있다" : "못 쓴다  "}  ${id.padEnd(36)} judge $${judge(m).toFixed(4)}`);
    if (!strict) console.log(`          strict json_schema 를 내세우지 않는다 — require_parameters 가 라우팅을 거부한다.`);
  }
  console.log(bad ? `\n  ${bad}개는 이 파이프라인으로 못 돌린다.\n` : `\n  전부 쓸 수 있다.\n`);
  process.exit(bad ? 1 : 0);
}


if (!useOffline && !hasCredentials()) {
  console.error(`자격증명이 없다 (${missingCredentials().join(", ")}). 이 스크립트는 모델을 실제로 부른다.

  find  ${FIND}
  judge ${JUDGE}

맥 앱 사이드바에 키를 넣어 두었다면 이 스크립트가 그걸 읽는다.
배관만 확인하려면 --offline 을 붙인다.`);
  process.exit(1);
}
// OpenRouter publishes every model's price, so ask it rather than keeping a
// copy here that goes stale. Only reached when one of the two models is routed
// through it; everything else is priced from the table in lib/provider.mjs.
if ([FIND, JUDGE].some((m) => providerOf(m) === "openrouter")) {
  const n = await loadRemotePrices();
  if (n) console.log(`  가격 ${n}개 모델을 OpenRouter 에서 받아 왔다.`);
}
for (const m of [FIND, JUDGE]) {
  if (!PRICE[m]) console.error(`  ※ ${m} 의 공시 가격을 모른다 — 비용은 빈칸으로 나온다.`);
}

const manifest = JSON.parse(await readFile(join(ROOT, "data/scenes/index.json"), "utf8"));
const lex = await loadLexicon();

await mkdir(join(ROOT, "data/bench"), { recursive: true });
const holdout = flag("holdout");
const cacheFile = useOffline
  ? join(ROOT, "data/bench/offline.sqlite")
  : join(ROOT, "data/bench",
      `${FIND}__${JUDGE}`.replace(/[^\w.-]/g, "_") + (holdout ? "_holdout" : "") + ".sqlite");
const cache = openCache(cacheFile);

console.log(`\n  find   ${FIND}`);
console.log(`  judge  ${JUDGE}${useOffline ? "   (고정값 — 실제로 부르지 않는다)" : ""}`);
console.log(`  캐시   ${cacheFile.replace(ROOT + "/", "")}\n`);

// --- run --------------------------------------------------------------------
const total = { invisible: 0, missed: 0, soft: 0, wrong: 0, falsePos: 0, unlisted: 0, cost: 0, asked: 0, nulls: 0, priced: true };
const rows = [];

const only = val("scene");
const sceneNames = Object.keys(manifest.scenes).filter((n) => !only || n === only);
if (only && !sceneNames.length) {
  console.error(`그런 장면이 없다: ${only}\n  있는 것: ${Object.keys(manifest.scenes).join(", ")}`);
  process.exit(1);
}
if (only) console.log(`  장면 하나만: ${only}`);
if (holdout) console.log(`  감춤: 심은 오류를 사전에서 빼고 돌린다 — 모델만이 잡을 수 있다.`);
if (only || holdout) console.log();

for (const name of sceneNames) {
  const entry = manifest.scenes[name];
  const era = { year: entry.year, place: entry.place, region: entry.region };
  const text = await readFile(join(ROOT, entry.file), "utf8");
  let expected;
  try {
    expected = JSON.parse(await readFile(join(ROOT, `data/expected/${name}.json`), "utf8"));
  } catch {
    console.log(`  ? ${name} — 기대값이 없다, 건너뛴다`);
    continue;
  }

  const notes = [];
  // Drop this scene's planted terms so the lexicon cannot answer for the
  // model. Everything else — the controls, the other scenes' terms — stays.
  const hidden = new Set(holdout ? Object.keys(expected.must_flag ?? {}) : []);
  const sceneLex = hidden.size
    ? indexLexicon({ ...lex,
        things: lex.things.filter((t) => !hidden.has(t.term)),
        people: lex.people.filter((t) => !hidden.has(t.term)) })
    : lex;

  if (hidden.size) {
    const gone = lex.things.length + lex.people.length
      - sceneLex.things.length - sceneLex.people.length;
    console.log(`        감춤 ${gone}개: ${[...hidden].join(", ")}`);
  }

  const { findings, usages } = await checkScene({
    text, era, lex: sceneLex, cache, sceneFile: entry.file,
    useModel: true, useOffline,
    onProgress: (m) => notes.push(m),
  });

  const byTerm = new Map();
  for (const f of findings) if (!byTerm.has(f.term)) byTerm.set(f.term, f);

  const want = expected.must_flag ?? {};
  const silent = new Set(expected.must_be_silent ?? []);

  // The same thing, named a little wider. A model that flags "나일론 끈" has
  // caught the planted 나일론; scoring that as invented noise would punish the
  // models that extract a whole phrase instead of a bare noun.
  //
  // baseForms is the product's own resolver, so the scorer cannot disagree with
  // the app about what 고춧가루 is. It handles 사이시옷 and refuses one-syllable
  // heads (차 is tea, 기차 a train). The suffix case is the scorer's alone:
  // 쇠창살 should count as 창살 found, but the app has no reason to date a term
  // by its tail.
  // Two strings are the same thing when they resolve to the same lexicon row.
  // This is what makes an English scene scorable at all: the key says 기계시계
  // and the flag reads "clock", which share nothing as text and everything as
  // fact. Resolution runs against the FULL lexicon even under --holdout, since
  // the question here is what the two names mean, not what the judge knew.
  const entryOf = (t) => judgeSpan(t, lex, era)?.entry;
  // Failing that: baseForms adds the 사이시옷 and hanja-gloss cases, and the
  // plain containment rules stay. The scorer is deliberately the more generous
  // of the two — it only decides whether the writer was shown the right word.
  const sameThing = (flagged, listed) => {
    if (flagged === listed) return true;
    const a = entryOf(flagged);
    if (a && a === entryOf(listed)) return true;
    return baseForms(flagged).includes(listed) ||
      (listed.length >= 2 &&
        (flagged.startsWith(listed) || flagged.endsWith(listed) || flagged.includes(` ${listed} `)));
  };

  const matches = (listed) => {
    const exact = byTerm.get(listed);
    if (exact) return exact;
    for (const f of byTerm.values()) if (sameThing(f.term, listed)) return f;
    return null;
  };

  // What the writer actually sees. A planted error is invisible if nothing was
  // flagged (놓침) or if it was judged fine (ok / 적합) — both leave the word
  // bare on the page. Underlined as 모름 when 그때 없다 was expected is 느슨:
  // weaker than it should be, but the writer is looking at the word.
  const missed = [];
  const invisible = [];
  const soft = [];
  const wrong = [];
  const falsePosExtra = [];
  for (const [term, v] of Object.entries(want)) {
    const got = matches(term);
    const planted = isFlagVerdict(v);
    if (!got || !isFlag(got)) {
      if (!got) missed.push(term);
      if (planted) invisible.push(`${term}${got ? `(${got.verdict})` : ""}`);
      else if (got && got.verdict !== v) wrong.push(`${term}: ${v} 기대 / ${got.verdict} 나옴 (${got.term})`);
      continue;
    }
    if (got.verdict === v) continue;
    // Flagged where the key says it should have passed: a false positive by
    // name, counted with the controls below rather than here.
    if (!planted) { falsePosExtra.push(`${term}(${got.verdict})`); continue; }
    soft.push(`${term}: ${v} 기대 / ${got.verdict} 나옴 (${got.term})`);
  }
  const falsePos = [...[...silent].filter((t) => matches(t) && isFlag(matches(t))), ...falsePosExtra];

  // Flagged, and on neither list. The expected files name the planted errors
  // and the controls, not every word in the scene — so this is where a model's
  // own invented doubt shows up. On 1911, which has nothing planted, it is the
  // only thing that can appear.
  const listed = [...Object.keys(want), ...silent];
  const unlisted = [...byTerm.values()]
    .filter((f) => isFlag(f) && !listed.some((l) => sameThing(f.term, l)))
    .map((f) => `${f.term}(${f.verdict})`);

  // Calibration: of the terms the judge was actually asked about this scene,
  // how many did it decline to date?
  const judged = [...byTerm.values()].filter((f) => f.origin === "model");
  const nulls = judged.filter((f) => f.entry?.available_from == null).length;

  // A model with no published price here contributes no number at all. The
  // alternative — treating it as free — would make an unpriced model look like
  // the cheapest thing on the table.
  let cost = 0;
  for (const [, u] of usages) {
    const c = costOf(u);
    if (c === null) total.priced = false;
    else cost += c;
  }

  total.missed += missed.length;
  total.invisible += invisible.length;
  total.soft += soft.length;
  total.wrong += wrong.length;
  total.falsePos += falsePos.length;
  total.unlisted += unlisted.length;
  total.cost += cost;
  total.asked += judged.length;
  total.nulls += nulls;

  const bad = invisible.length + soft.length + wrong.length + falsePos.length + unlisted.length;
  console.log(`  ${bad === 0 ? "통과" : "실패"}  ${name}  (${era.year} · ${era.place} · ${era.region})`);
  console.log(`        표시 ${findings.filter(isFlag).length}곳 / 검출 ${findings.length}곳 · 모델이 연대 매김 ${judged.length}개 (null ${nulls}) · ${total.priced ? `$${cost.toFixed(4)}` : "가격 미확인"}`);
  if (invisible.length) console.log(`        안 보임: ${invisible.join(", ")}   <- 원고에 그대로 남는다`);
  for (const w of soft) console.log(`        느슨: ${w}`);
  for (const w of wrong) console.log(`        판정 다름: ${w}`);
  if (falsePos.length) console.log(`        거짓 양성: ${falsePos.join(", ")}`);
  if (unlisted.length) console.log(`        사전 밖 표시: ${unlisted.join(", ")}`);
  rows.push({ scene: name, invisible, missed, soft, wrong, falsePos, unlisted, judged: judged.length, nulls, cost });
}

const nullRate = total.asked ? Math.round((total.nulls / total.asked) * 100) : 0;
console.log(`\n  안 보임 ${total.invisible} (그중 놓침 ${total.missed}) · 느슨 ${total.soft} · 판정 다름 ${total.wrong} · 거짓 양성 ${total.falsePos} · 사전 밖 ${total.unlisted}`);
console.log(`  모델이 연대 매김 ${total.asked}개 중 null ${total.nulls}개 (${nullRate}%)`);
console.log(`  ${sceneNames.length === 1 ? "이 장면" : `${sceneNames.length}개 장면 전부`}: ${total.priced ? `$${total.cost.toFixed(4)}` : `토큰만 — 이 모델의 공시 가격을 넣어 두지 않았다`}  (같은 쌍 재실행은 캐시에서 — $0)\n`);

if (!useOffline) {
  // One row per (find, judge, holdout, scope). Without holdout in the key, a
  // --holdout run overwrites the shipped-app run for the same pair and the
  // table silently shows only the harder of the two.
  const same = (r) => r.find === FIND && r.judge === JUDGE
    && !!r.holdout === !!holdout && (r.scope ?? "all") === (only ?? "all");
  const runs = load().filter((r) => !same(r));
  runs.push({
    find: FIND, judge: JUDGE, at: new Date().toISOString(),
    scenes: sceneNames.length, scope: only ?? "all", holdout,
    invisible: total.invisible, missed: total.missed, soft: total.soft, wrong: total.wrong, falsePos: total.falsePos,
    unlisted: total.unlisted, nullRate, cost: total.priced ? total.cost : null, rows,
  });
  await writeFile(RESULTS, JSON.stringify(runs, null, 2) + "\n");
  console.log(`  기록: ${RESULTS.replace(ROOT + "/", "")}  (npm run bench -- --table 로 비교)\n`);
}

cache.close();
// 안 보임 first: a run that underlines everything it should is usable even with
// noise to clear, and a quiet run that lets an error through is not.
process.exit(total.invisible + total.soft + total.falsePos + total.unlisted > 0 ? 1 : 0);
