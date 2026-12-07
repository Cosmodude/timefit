// Timefit backend, as a function.
//
// Two callers: `npm run api` (server/index.mjs) and the Mac app
// (electron/main.mjs). The app chooses its own port, keeps the cache somewhere
// writable, and is the only one allowed to store a key — so all three are
// arguments instead of constants.
//
// The draft is POSTed, checked, and the findings come back. Nothing is stored:
// the text is not written to disk, not logged, and not sent anywhere except the
// model call itself — which is off entirely in lexicon-only mode. That is what
// "글이 내 컴퓨터를 떠나지 않습니다" has to mean in the code, not just on a slide.

import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { readFile } from "node:fs/promises";
import { writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadLexicon } from "../lib/lexicon.mjs";
import { openCache } from "../lib/cache.mjs";
import { checkScene } from "../lib/check.mjs";
import {
  hasCredentials, credentialTail, model, provider, detectProvider,
  installKey, clearKey, keyFileFor, useSavedKey, setModel, defaultModelFor,
  isPinned, costOf, split, missingCredentials,
  budget, spent, loadRemotePrices, providersInUse,
} from "../lib/model.mjs";

export async function start({
  port = Number(process.env.PORT ?? 8799),
  host = "127.0.0.1",
  cacheFile = undefined,  // undefined = the repo's data/cache.sqlite
  keyDir = null,          // null = this process will not store a key at all
  root = ROOT,            // where data/ and dist/ live
} = {}) {
  const app = Fastify({ logger: false, bodyLimit: 4 * 1024 * 1024 });

  // Launched from Finder there is no shell, so none of the writer's exported
  // variables are here. An env var still wins when there is one; otherwise the
  // key comes from a file this process owns. The window never sees either.
  let keySource = hasCredentials() ? "환경변수" : null;
  if (!keySource && keyDir && useSavedKey(keyDir)) keySource = "파일";

  // Loaded once. Edit overrides.json + rebuild, then restart to pick it up.
  const lex = await loadLexicon();
  const manifest = JSON.parse(await readFile(join(root, "data/scenes/index.json"), "utf8"));
  const cache = openCache(cacheFile);

  // Anthropic's and OpenAI's own ids are priced in the source. Everything
  // reached through OpenRouter is not, so without this the window would show a
  // blank cost and the budget would count every call as unpriced. The fetch is
  // free and failing it only costs us the figures.
  if (providersInUse().some((p) => p === "openrouter")) await loadRemotePrices();

  // The last four characters, the way every tool shows a stored key. The key
  // itself is never in a response — the window has no reason to hold it.
  const status = () => ({
    // Two jobs, possibly two models. The status line says so rather than
    // naming one of them and being wrong about the other.
    model: model("judge"),
    modelFind: model("find"),
    split: split(),
    provider: provider("judge"),
    modelPinned: isPinned(),
    missing: missingCredentials(),
    credentials: hasCredentials(),
    keyEditable: Boolean(keyDir),
    keySource,
    keyTail: hasCredentials() ? credentialTail() : null,
    budget: budget(),
    spent: spent(),
    regions: lex.regions,
    things: lex.things.length,
    people: lex.people.length,
    cache: cache.stats(),
  });

  app.get("/api/status", async () => status());

  // Set the key, or clear it with an empty one. Only the app can reach this:
  // `npm run api` passes no keyDir, so a stray local process cannot park a
  // secret on disk through a port that happens to be listening.
  // The four things that can go wrong when saving a key are the only server
  // messages a writer ever reads, so they follow the interface language.
  const SAY = {
    ko: {
      noStore: "이 실행에서는 키를 저장하지 않는다.",
      shape: "키 모양이 아니다. 한 줄로, 공백 없이.",
      unknown: "어느 쪽 키인지 모르겠다. sk-ant-… (Anthropic), sk-or-… (OpenRouter), sk-… (OpenAI).",
      pinned: (m, p) => `TIMEFIT_MODEL이 ${m}로 지정되어 있다. 이 키는 ${p} 것이다.`,
    },
    en: {
      noStore: "This run does not store keys.",
      shape: "That is not a key. One line, no spaces.",
      unknown: "Can't tell whose key this is. sk-ant-… (Anthropic), sk-or-… (OpenRouter), sk-… (OpenAI).",
      pinned: (m, p) => `TIMEFIT_MODEL is pinned to ${m}. This key is a ${p} one.`,
    },
  };

  app.post("/api/key", async (req, reply) => {
    const say = SAY[req.body?.lang === "en" ? "en" : "ko"];
    if (!keyDir) return reply.code(403).send({ error: say.noStore });
    const key = String(req.body?.key ?? "").trim();
    if (key) {
      if (/\s/.test(key) || key.length < 20) {
        return reply.code(400).send({ error: say.shape });
      }
      // A key says which company it belongs to, so the writer pastes whichever
      // one they have and the app picks the matching model. No menu to get
      // wrong, and no way to end up with an OpenAI key aimed at Anthropic.
      const p = detectProvider(key);
      if (!p) {
        return reply.code(400).send({ error: say.unknown });
      }
      if (isPinned() && p !== provider()) {
        return reply.code(400).send({ error: say.pinned(model(), p) });
      }
      writeFileSync(join(keyDir, keyFileFor(p)), key + "\n", { mode: 0o600 });
      if (!isPinned()) setModel(defaultModelFor(p));
      installKey(key, p);   // also drops the memoised client
      keySource = "파일";
    } else {
      // 지우기 removes the key in use, not every key the writer ever saved. So
      // after clearing it, look again the way a fresh start would: if their
      // other vendor's key is still on disk, fall back to it now rather than
      // reporting "no credentials" and then finding one on the next launch.
      const p = provider();
      rmSync(join(keyDir, keyFileFor(p)), { force: true });
      clearKey(p);
      keySource = hasCredentials() ? "환경변수" : (useSavedKey(keyDir) ? "파일" : null);
    }
    return status();
  });

  app.get("/api/scenes", async () => {
    const out = [];
    for (const [name, e] of Object.entries(manifest.scenes)) {
      out.push({
        name, year: e.year, place: e.place, region: e.region,
        origin: e.origin, note: e.note,
        isSample: manifest.samples.includes(name),
        text: await readFile(join(root, e.file), "utf8"),
      });
    }
    return { samples: manifest.samples, scenes: out };
  });

  app.post("/api/check", async (req, reply) => {
    const { text, year, place, region, useModel, scene } = req.body ?? {};
    if (typeof text !== "string") return reply.code(400).send({ error: "text가 없다." });
    const era = {
      year: Number(year) || 1702,
      place: String(place ?? "제주"),
      region: String(region ?? "조선"),
    };
    // Resolved through the manifest's own keys, never joined as a path — the
    // scene name comes from the window, and `../` must not reach the disk.
    const sceneFile = manifest.scenes[scene]?.file;
    const started = Date.now();
    const notes = [];
    try {
      const { findings, usages, unjudged } = await checkScene({
        text, era, lex, cache, sceneFile,
        useModel: Boolean(useModel),
        useOffline: Boolean(useModel) && !hasCredentials(),
        onProgress: (m) => notes.push(m),
      });
      // Names we declined to date. Not an underline — but not hidden either,
      // or the writer cannot tell silence from ignorance.
      if (unjudged?.length) {
        notes.push(`사전에 없는 이름 ${unjudged.length}개는 판단하지 않았다: ${unjudged.join(", ")}`);
      }
      return {
        era,
        ms: Date.now() - started,
        notes,
        // Only what the sidebar needs. The draft is not echoed back.
        findings: findings.map((f) => ({
          term: f.term, start: f.start, end: f.end,
          verdict: f.verdict, 근거: f.근거 ?? null, axis: f.axis ?? null,
          category: f.category, kind: f.kind, origin: f.origin,
          source: f.source ?? null,
          // Which lexicon entry answered, when the text says something else:
          // 고춧가루 is dated through 고추.
          listed: f.listed ?? f.via ?? null,
          // Why an underline was softened — the sentence itself put the word
          // outside the scene. lib/context.mjs.
          frame: f.frame ?? null, cue: f.cue ?? null, was: f.was ?? null,
          verify: Boolean(f.entry?.verify), disputed: Boolean(f.entry?.disputed),
        })),
        usages: usages.map(([label, u]) => ({
          label,
          input: u.input, output: u.output,
          cacheRead: u.cachedRead, cacheWrite: u.cacheWrite,
          cost: costOf(u),   // null when this model has no published price here
        })),
      };
    } catch (err) {
      // The one error with a shape worth keeping: the writer hit their own
      // ceiling, and the number they need is how much of it is gone.
      if (err?.code === "BUDGET") {
        const en = req.body?.lang === "en";
        // When part of the ceiling is assumed rather than known, say so. The
        // writer may well be nowhere near $5 of real spend, and being told the
        // difference is what lets them decide whether to raise the ceiling.
        const assumed = err.assumed > 0
          ? (en
              ? ` $${err.assumed.toFixed(4)} of that is assumed, for calls on a model with no published price.`
              : ` 그중 $${err.assumed.toFixed(4)}는 공시 가격이 없는 모델에 쓴 것으로 어림한 값이다.`)
          : "";
        return reply.code(402).send({
          error: (en
            ? `Budget reached — $${err.spent.toFixed(4)} of $${err.budget.toFixed(2)} spent. Raise TIMEFIT_BUDGET_USD or clear the ledger to keep going.`
            : `한도에 닿았다 — $${err.budget.toFixed(2)} 중 $${err.spent.toFixed(4)} 썼다. 더 하려면 TIMEFIT_BUDGET_USD를 올리거나 장부를 비운다.`) + assumed,
          code: "BUDGET",
        });
      }
      return reply.code(500).send({ error: String(err.message ?? err) });
    }
  });

  // Serve the built front end when it exists, so the demo runs as one process.
  // In the Mac app this is the only way the UI is served — there is no Vite.
  const dist = join(root, "dist");
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.code(404).send({ error: "not found" });
      return reply.sendFile("index.html");
    });
  }

  await app.listen({ port, host });
  const actual = app.server.address().port;   // port 0 means "any free one"

  return {
    port: actual,
    url: `http://${host}:${actual}`,
    lex,
    cache,
    get keySource() { return keySource; },
    async close() { await app.close(); cache.close(); },
  };
}
