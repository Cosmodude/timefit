#!/usr/bin/env node
// Check a scene and print verdicts with character offsets.
//
// Two modes:
//   (default)  사전만 본다. 모델을 쓰지 않는다. 즉시, 무료, 오프라인.
//   --model    모델이 명사구를 뽑고, 사전에 없는 낱말만 연대를 묻는다. 결과는 캐시된다.
//
// The offsets are the point: they are what the editor turns into an underline.
//
// Usage:
//   node scripts/check-scene.mjs 1911-yeniseisk            # 매니페스트의 이름
//   node scripts/check-scene.mjs path/to/scene.txt --year 1911 --place 예니세이스크 --region 러시아
//   node scripts/check-scene.mjs 1702-jeju-gwana --model   # 모델로 낱말까지 찾기
//   node scripts/check-scene.mjs 1702-jeju-gwana --all     # 통과한 항목까지 보기

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, loadLexicon } from "../lib/lexicon.mjs";
import { openCache } from "../lib/cache.mjs";
import { checkScene, isFlag } from "../lib/check.mjs";
import { hasCredentials, model, costOf, useSavedKey } from "../lib/model.mjs";

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith("--")));
const value = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};
const VALUED = ["--year", "--place", "--region"];
const positional = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && VALUED.includes(argv[i - 1])));

const manifest = JSON.parse(await readFile(join(ROOT, "data/scenes/index.json"), "utf8"));
const target = positional[0] ?? manifest.samples[0];
const entry = manifest.scenes[target];
if (!entry && !target.includes("/")) {
  console.error(`'${target}' 은 매니페스트에 없다. 있는 장면: ${Object.keys(manifest.scenes).join(", ")}`);
  process.exit(1);
}

const sceneFile = entry?.file ?? target;
const era = {
  year: Number(value("year", entry?.year ?? 1702)),
  place: value("place", entry?.place ?? "제주"),
  region: value("region", entry?.region ?? "조선"),
};
const showAll = flags.has("--all");
const useModel = flags.has("--model");
// The app's saved key counts as credentials — otherwise --model would quietly
// run on the fixture for someone who has already set a key up in the app.
if (useModel && !flags.has("--offline")) useSavedKey();
const useOffline = flags.has("--offline") || (useModel && !hasCredentials());

const lex = await loadLexicon();
const text = await readFile(join(ROOT, sceneFile), "utf8");
const cache = openCache();

const { findings, usages, unjudged } = await checkScene({
  text, era, lex, cache, sceneFile, useModel, useOffline,
  onProgress: (m) => console.error(`  ${m}`),
});

// --- report ------------------------------------------------------------------
const line = (off) => text.slice(0, off).split("\n").length;
const shown = showAll ? findings : findings.filter(isFlag);
const mark = { "그때 없다": "✕", "모름": "?", "적합": "✓", ok: "·" };
const axis = (f) => (f.axis ? ` <${f.axis}>` : "");
// 문장이 변호한 낱말. 원래 판정도 함께 보여 준다 — 무엇이 내려갔는지가
// 고칠 때 보고 싶은 것이다.
const frame = (f) => (f.frame ? ` {${f.frame}${f.was && f.was !== f.verdict ? ` ← ${f.was}` : ""}}` : "");
const tag = { lexicon: "", cache: " [캐시]", model: " [모델]" };

console.log(`\n  ${target}  (${sceneFile})`);
console.log(`  해 ${era.year} · 곳 ${era.place} · 지역 ${era.region}${useModel ? (useOffline ? " · 고정값" : ` · ${model()}`) : " · 사전만"}`);
console.log(`  ${text.length}자, 표시 ${shown.length}곳 / 검출 ${findings.length}곳\n`);

for (const f of shown) {
  // 고춧가루 was dated through the 고추 entry; say so rather than implying the
  // compound itself is in the lexicon.
  const head = f.listed ?? f.via;
  console.log(`  ${mark[f.verdict]} ${f.verdict.padEnd(6)} ${f.term}${head ? ` (← ${head})` : ""}  [${f.start}-${f.end}] L${line(f.start)} (${f.category})${axis(f)}${frame(f)}${tag[f.origin] ?? ""}`);
  if (f.근거) console.log(`      근거: ${f.근거}`);
  if (f.source) console.log(`      출처: ${f.source}${f.entry?.verify ? "  ⚠ 확인 필요" : ""}${f.entry?.disputed ? "  ⚠ 정설 없음" : ""}`);
  if (f.origin === "model") console.log(`      ※ 모델이 낸 연대다. overrides.json 으로 옮기기 전에 사람이 확인해야 한다.`);
  console.log();
}

const counts = findings.reduce((a, f) => ((a[f.verdict] = (a[f.verdict] ?? 0) + 1), a), {});
const origins = findings.reduce((a, f) => ((a[f.origin] = (a[f.origin] ?? 0) + 1), a), {});
console.log(`  ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(" · ") || "검출 없음"}`);
console.log(`  출처: ${Object.entries(origins).map(([k, v]) => `${k} ${v}`).join(" · ") || "-"}`);
// 이름은 사전에 있는 것만 판단한다. 나머지는 표시하지 않되, 숨기지도 않는다 —
// 작가가 보고 overrides.json 에 넣을 수 있어야 한다.
if (unjudged.length) console.log(`  판단 안 함 (사전에 없는 이름 ${unjudged.length}): ${unjudged.join(", ")}`);
let total = 0;
for (const [label, u] of usages) {
  const c = costOf(u);
  total += c ?? 0;
  console.log(`  ${label}: 입력 ${u.input} (캐시 읽기 ${u.cachedRead}, 캐시 쓰기 ${u.cacheWrite}) · 출력 ${u.output}${c === null ? "" : ` · $${c.toFixed(4)}`}`);
}
// What this run actually cost the writer. The second run on the same draft
// costs nothing — that is the claim this line exists to check.
if (usages.length) console.log(`  이 실행: $${total.toFixed(4)}`);
const s = cache.stats();
console.log(`  캐시: 낱말 ${s.terms}개 · 장면 ${s.scenes}개`);
if (!showAll) console.log(`  (--all 로 통과한 항목까지 보기)\n`);
cache.close();
