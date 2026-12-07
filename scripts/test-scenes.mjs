#!/usr/bin/env node
// Regression runner over the scenes in data/scenes/index.json.
//
// Two kinds of failure, and the second one matters more:
//   놓침  (missed)      — 걸려야 하는 것을 못 걸렀다
//   거짓  (false flag)   — 멀쩡한 문장을 틀렸다고 잡았다
// A tool that flags correct prose gets switched off faster than one that
// misses things, so 거짓 is the failure to watch.
//
// Lexicon-only by default: deterministic, free, no network. --model to include
// the model path.
//
// Usage: node scripts/test-scenes.mjs [--model] [--offline] [--all]

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, loadLexicon } from "../lib/lexicon.mjs";
import { openCache } from "../lib/cache.mjs";
import { checkScene, isFlag } from "../lib/check.mjs";
import { hasCredentials } from "../lib/model.mjs";

const argv = process.argv.slice(2);
const useModel = argv.includes("--model");
const useOffline = argv.includes("--offline") || (useModel && !hasCredentials());
const onlySamples = !argv.includes("--all");

const manifest = JSON.parse(await readFile(join(ROOT, "data/scenes/index.json"), "utf8"));
const lex = await loadLexicon();
const cache = openCache();

const names = onlySamples ? manifest.samples : Object.keys(manifest.scenes);
let failures = 0;

for (const name of names) {
  const entry = manifest.scenes[name];
  const era = { year: entry.year, place: entry.place, region: entry.region };
  const text = await readFile(join(ROOT, entry.file), "utf8");
  let expected;
  try {
    expected = JSON.parse(await readFile(join(ROOT, `data/expected/${name}.json`), "utf8"));
  } catch {
    console.log(`\n  ? ${name} — 기대값 파일이 없다 (data/expected/${name}.json)`);
    continue;
  }

  const { findings } = await checkScene({ text, era, lex, cache, sceneFile: entry.file, useModel, useOffline });
  const byTerm = new Map();
  for (const f of findings) if (!byTerm.has(f.term)) byTerm.set(f.term, f);

  const missed = [];
  const wrongVerdict = [];
  for (const [term, want] of Object.entries(expected.must_flag ?? {})) {
    const got = byTerm.get(term);
    if (!got) missed.push(term);
    else if (got.verdict !== want) wrongVerdict.push(`${term}: ${want} 기대, ${got.verdict} 나옴`);
  }
  const falseFlags = (expected.must_be_silent ?? []).filter((t) => {
    const got = byTerm.get(t);
    return got && isFlag(got);
  });

  const ok = !missed.length && !wrongVerdict.length && !falseFlags.length;
  if (!ok) failures++;
  console.log(`\n  ${ok ? "통과" : "실패"}  ${name}  (${era.year} · ${era.place} · ${era.region})`);
  console.log(`        검출 ${findings.length}곳, 표시 ${findings.filter(isFlag).length}곳`);
  if (missed.length) console.log(`        놓침: ${missed.join(", ")}`);
  if (wrongVerdict.length) for (const w of wrongVerdict) console.log(`        판정 다름: ${w}`);
  if (falseFlags.length) console.log(`        거짓 양성: ${falseFlags.join(", ")}   <- 가장 나쁜 실패`);
}

console.log(`\n  ${names.length - failures}/${names.length} 통과${useModel ? (useOffline ? " (고정값)" : " (모델)") : " (사전만)"}\n`);
cache.close();
process.exit(failures ? 1 : 0);
