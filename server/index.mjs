#!/usr/bin/env node
// `npm run api` — the backend on a fixed port, for the browser and the CLI.
// The Mac app calls start() directly; see electron/main.mjs.

import { start } from "./app.mjs";
import { hasCredentials, model, provider } from "../lib/model.mjs";

const { url, lex, cache } = await start();

console.log(`timefit api  ${url}`);
console.log(`  사전 ${lex.things.length}개 · 인물 ${lex.people.length}명 · 지역 ${lex.regions.join(", ")}`);
console.log(`  모델 ${hasCredentials() ? `${model()} (${provider()})` : "자격증명 없음 — 사전만"}`);
console.log(`  캐시 ${cache.stats().terms}개 용어 · ${cache.stats().scenes}개 장면`);
