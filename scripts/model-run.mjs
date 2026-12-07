#!/usr/bin/env node
// What does the model button actually add?
//
// `npm run check -- X --model` prints one run. The question this script answers
// needs two: the lexicon alone, then the lexicon plus the model, with the
// difference between them named. On a scene with no planted errors — the 1911
// manuscript — every flag the model adds is either a real find or noise, and
// there is no third possibility. That is the number worth paying for.
//
// Usage:
//   node scripts/model-run.mjs 1911-yeniseisk
//   node scripts/model-run.mjs 1702-jeju-gwana --offline

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, loadLexicon } from "../lib/lexicon.mjs";
import { openCache } from "../lib/cache.mjs";
import { checkScene, isFlag } from "../lib/check.mjs";
import { hasCredentials, model, costOf, useSavedKey } from "../lib/model.mjs";

const argv = process.argv.slice(2);
const useOffline = argv.includes("--offline");
const target = argv.find((a) => !a.startsWith("--")) ?? "1911-yeniseisk";

if (!useOffline) useSavedKey();
if (!useOffline && !hasCredentials()) {
  console.error(`자격증명이 없다. 이 스크립트는 모델을 실제로 부른다.

  ANTHROPIC_API_KEY=... node scripts/model-run.mjs ${target}

맥 앱 사이드바에 키를 넣어 두었다면 이 스크립트가 그걸 읽는다.
키 없이 배관만 확인하려면 --offline 을 붙인다.`);
  process.exit(1);
}

const manifest = JSON.parse(await readFile(join(ROOT, "data/scenes/index.json"), "utf8"));
const entry = manifest.scenes[target];
if (!entry) {
  console.error(`'${target}' 은 매니페스트에 없다. 있는 장면: ${Object.keys(manifest.scenes).join(", ")}`);
  process.exit(1);
}
const era = { year: entry.year, place: entry.place, region: entry.region };
const text = await readFile(join(ROOT, entry.file), "utf8");

const lex = await loadLexicon();
const cache = openCache();
const run = (useModel) =>
  checkScene({ text, era, lex, cache, sceneFile: entry.file, useModel, useOffline,
               onProgress: (m) => console.error(`  ${m}`) });

console.log(`\n  ${target}  ${era.year} · ${era.place} · ${era.region}`);
console.log(`  ${text.length}자 · ${useOffline ? "고정값" : model()}\n`);

console.error("사전만:");
const before = await run(false);
console.error("\n모델까지:");
const after = await run(true);

const flags = (r) => new Map(r.findings.filter(isFlag).map((f) => [f.term, f]));
const fb = flags(before);
const fa = flags(after);
const line = (off) => text.slice(0, off).split("\n").length;

const added = [...fa.values()].filter((f) => !fb.has(f.term));
const lost = [...fb.values()].filter((f) => !fa.has(f.term));

console.log(`\n  사전만:   검출 ${before.findings.length}곳 · 표시 ${fb.size}낱말`);
console.log(`  모델까지: 검출 ${after.findings.length}곳 · 표시 ${fa.size}낱말\n`);

if (!added.length) console.log("  모델이 더 찾은 것: 없다.\n");
else {
  console.log(`  모델이 더 찾은 것 ${added.length}낱말 — 심어 둔 오류가 없는 원고라면 이게 곧 잡음이다:\n`);
  for (const f of added) {
    console.log(`  ${f.verdict === "그때 없다" ? "✕" : "?"} ${f.verdict.padEnd(6)} ${f.term}  L${line(f.start)} (${f.category})  [${f.origin}]`);
    if (f.근거) console.log(`      ${f.근거}`);
    if (f.entry?.confidence) console.log(`      confidence ${f.entry.confidence}`);
    console.log();
  }
}
if (lost.length) console.log(`  모델을 켜고 사라진 표시: ${lost.map((f) => f.term).join(", ")}\n`);

// Every term the model dated, flagged or not. The silent ones matter as much:
// a correct 0 on 동헌 is the difference between a usable tool and a noisy one.
const dated = after.findings.filter((f) => f.origin === "model");
const uniq = [...new Map(dated.map((f) => [f.term, f])).values()];
if (uniq.length) {
  console.log(`  모델이 연대를 매긴 낱말 ${uniq.length}개:`);
  for (const f of uniq) {
    const a = f.entry?.available_from;
    console.log(`    ${f.term.padEnd(10)} available_from ${a === null || a === undefined ? "null (모름)" : a}  -> ${f.verdict}`);
  }
  console.log();
}

let total = 0;
for (const [label, u] of after.usages) {
  const c = costOf(u);
  total += c ?? 0;
  console.log(`  ${label}: 입력 ${u.input} (캐시 읽기 ${u.cachedRead}, 쓰기 ${u.cacheWrite}) · 출력 ${u.output}${c === null ? "" : ` · $${c.toFixed(4)}`}`);
}
if (after.usages.length) console.log(`\n  이 실행: $${total.toFixed(4)}  (같은 원고 두 번째 실행은 캐시에서 — $0)\n`);
cache.close();
