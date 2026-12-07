// Who answers, and what it costs. The only file in Timefit that names a vendor.
//
// Timefit asks a model for exactly two things (lib/model.mjs): which noun
// phrases are era-sensitive, and what year a term dates to in a region. Both
// come back as a schema, never as prose, and the dates are then judged, located
// and cached locally. So the model is a lookup with a bill attached, not the
// product — and which company serves it is a detail that belongs behind one
// function. That is the claim this file exists to keep honest.
//
// The two jobs are not alike, so each gets its own model:
//
//   find  — pull era-sensitive nouns out of Korean prose. Easy, and it reads the
//           whole manuscript, so it is input-heavy and wants a cheap model.
//   judge — date 성냥 in 1702 제주. A short word list in, obscure regional
//           history out. Cheap on tokens, expensive in reasoning, and the one
//           thing a small model is genuinely bad at.
//
// One model for both compromises in one direction or the other.

import { readFileSync, writeFileSync, chmodSync } from "node:fs";

export const JOBS = ["find", "judge"];

// Everyone except Anthropic and OpenAI serves an OpenAI-shaped endpoint, so the
// same SDK reaches all of them with a different base URL. They speak
// chat.completions rather than responses, which is the only thing that differs
// in the call below.
//
// Each entry is a model-name prefix, where to send it, and which variable holds
// the key. Adding a vendor is a row here and nothing else — that is the point of
// keeping every vendor in one file.
//
// Two warnings that apply to all of them, and to Timefit specifically:
//   - Structured output support varies. This pipeline needs strict json_schema,
//     not a JSON-ish mode; an endpoint that ignores the schema fails loudly in
//     parse() rather than returning something half-right.
//   - The draft goes to whoever serves the model. "글이 내 컴퓨터를 떠나지
//     않습니다" stops being true the moment you point this at any of them, free
//     tier or paid, in any country. Benchmark with the planted-error scenes,
//     which we wrote; keep a real manuscript on the lexicon path.
const COMPAT = {
  // One key, every model, live prices — so this is the way in for anything
  // below. A model name with a slash means OpenRouter and nothing else, which
  // keeps the rule unambiguous: "deepseek/deepseek-chat" routes here,
  // "deepseek-chat" goes direct to DeepSeek.
  //
  // require_parameters is not optional for us. Off by default, OpenRouter will
  // happily route to a provider that ignores response_format and answers with
  // loose JSON; on, it only picks endpoints that honour the strict schema. A
  // silently ignored schema is the worst failure this pipeline can have, so we
  // would rather the request fail than come back plausible.
  openrouter: {
    match: /\//, env: ["OPENROUTER_API_KEY"],
    base: "https://openrouter.ai/api/v1",
    // Do not swap this for a cheap model on the strength of a bench run that
    // shows 놓침 0. Until 2026-11-29 the --holdout filter rebuilt only the
    // lexicon's arrays and not its lookup maps, so every "the model found it
    // unaided" result was the lexicon answering. With that fixed, the cheap
    // judges return ok for 볼펜 at the Somme. The judge is the one job worth
    // paying for; scripts/bench.mjs --table has the numbers.
    default: "anthropic/claude-haiku-5.5",
    body: { provider: { require_parameters: true } },
  },
  // Free with no card, which is why it is first. Google may train on free-tier
  // input, so benchmark only.
  gemini: {
    match: /^gemini/, env: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    base: "https://generativelanguage.googleapis.com/v1beta/openai/",
    default: "gemini-flash-latest",
  },
  deepseek: {
    match: /^deepseek/, env: ["DEEPSEEK_API_KEY"],
    base: "https://api.deepseek.com/v1",
    default: "deepseek-chat",
  },
  zhipu: {
    match: /^glm/, env: ["ZHIPU_API_KEY", "GLM_API_KEY"],
    base: "https://api.z.ai/api/paas/v4",
    default: "glm-5.3-flash",
  },
  qwen: {
    match: /^qwen/, env: ["DASHSCOPE_API_KEY", "QWEN_API_KEY"],
    base: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    default: "qwen-plus",
  },
  moonshot: {
    match: /^(kimi|moonshot)/, env: ["MOONSHOT_API_KEY"],
    base: "https://api.moonshot.ai/v1",
    default: "kimi-k2-turbo-preview",
  },
};

const DEFAULT = {
  anthropic: "claude-opus-5-5",
  openai: "gpt-5.5",
  ...Object.fromEntries(Object.entries(COMPAT).map(([k, v]) => [k, v.default])),
};

// Provider from the model name, not from a second variable that could disagree
// with it. One thing to set; a typo fails loudly instead of calling elsewhere.
export function providerOf(m) {
  for (const [name, c] of Object.entries(COMPAT)) if (c.match.test(m)) return name;
  if (/^(gpt|o\d|chatgpt)/.test(m)) return "openai";
  return "anthropic";
}

// Any compat vendor's base URL can be overridden, which is also how a local
// server works: point one at http://localhost:11434/v1/ for Ollama and nothing
// leaves the machine.
const baseFor = (p) =>
  process.env[`TIMEFIT_BASE_URL_${p.toUpperCase()}`] ?? COMPAT[p].base;

let _base = process.env.TIMEFIT_MODEL ?? DEFAULT.anthropic;
const _per = { find: process.env.TIMEFIT_MODEL_FIND, judge: process.env.TIMEFIT_MODEL_JUDGE };
// True when the writer named a model, so pasting a key must not silently
// override the choice they made deliberately.
let pinned = Boolean(process.env.TIMEFIT_MODEL || _per.find || _per.judge);

// No job argument means "the model this run is about" — what a status line or a
// cache row should say. That is the judging model: it decides the verdicts.
export const model = (job) => (job && _per[job]) || _base;
export const provider = (job) => providerOf(model(job));
export const isPinned = () => pinned;
export const defaultModelFor = (p) => DEFAULT[p];
export const split = () => model("find") !== model("judge");

// Naming a model is naming a model, whether it came from the environment or
// from a flag. Without this, useSavedKey() treats a run started with
// `--judge X` as one that never chose, and replaces X with the key's default.
export function setModel(m, job = null) {
  if (job) _per[job] = m;
  else _base = m;
  pinned = true;
  resetClients();
  return model(job);
}

// --- credentials -------------------------------------------------------------
// Each vendor reads its own variable. Nothing here ever logs or returns a key.

const ENV = {
  anthropic: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"],
  openai: ["OPENAI_API_KEY"],
  ...Object.fromEntries(Object.entries(COMPAT).map(([k, v]) => [k, v.env])),
};

export const keyFileFor = (p) => `${p}-key.txt`;
const keyed = (p) => ENV[p].some((v) => process.env[v]);

// Every provider this run will actually call. With the jobs split across two
// companies, one key is not enough, and finding that out on the paid call is
// the wrong time.
export const providersInUse = () => [...new Set(JOBS.map((j) => provider(j)))];
export const hasCredentials = () => providersInUse().every(keyed);
export const missingCredentials = () => providersInUse().filter((p) => !keyed(p));
export const credentialTail = (p = provider("judge")) =>
  (process.env[ENV[p][0]] ?? "").slice(-4) || null;

export function installKey(key, p = detectProvider(key) ?? provider("judge")) {
  process.env[ENV[p][0]] = key;
  resetClients();
  return p;
}

export function clearKey(p = provider("judge")) {
  for (const v of ENV[p]) delete process.env[v];
  resetClients();
}

// A key announces its own vendor. Anthropic's are sk-ant-…; OpenAI's are sk-…
// without that marker. Guessing from the prefix means the writer pastes a key
// and the app works out the rest, instead of asking them which menu to pick.
export function detectProvider(key) {
  const k = key.trim();
  if (k.startsWith("sk-ant-")) return "anthropic";
  // Before the bare sk- test: an OpenRouter key is sk-or-v1-… and would
  // otherwise be read as an OpenAI key and sent to the wrong company.
  if (k.startsWith("sk-or-")) return "openrouter";
  if (k.startsWith("sk-")) return "openai";
  // AI Studio keys start AIza and carry no vendor word, so this is shape, not
  // a label. Narrow enough not to catch the other two.
  if (/^AIza[\w-]{30,}$/.test(k)) return "gemini";
  // The rest look alike — hex, or a dot-separated pair — so a pasted key
  // cannot be routed by shape. Those come from an environment variable
  // instead; the README names them.
  return null;
}

// The key the Mac app saved, if there is one. The app writes it 0600 into its
// userData directory when the writer pastes it into the sidebar; the CLI reads
// the same file so the key is typed once, by the person it belongs to, and
// never on a command line where it would land in shell history.
export function useSavedKey(dir = appSupportDir()) {
  if (hasCredentials()) return true;
  if (!dir) return false;
  const read = (p) => {
    try {
      const key = readFileSync(`${dir}/${keyFileFor(p)}`, "utf8").trim();
      return key || null;
    } catch { return null; }
  };
  // First fill in whatever the current choice of models actually needs.
  let any = false;
  for (const p of missingCredentials()) {
    const key = read(p);
    if (key) { installKey(key, p); any = true; }
  }
  if (hasCredentials()) return true;
  // Still short. If the writer did not name a model, follow the key they do
  // have rather than failing on a default they never chose.
  if (!pinned) {
    for (const p of Object.keys(DEFAULT)) {
      const key = read(p);
      if (!key) continue;
      setModel(DEFAULT[p]);
      _per.find = undefined;
      _per.judge = undefined;
      installKey(key, p);
      return true;
    }
  }
  return any && hasCredentials();
}

function appSupportDir() {
  if (process.platform !== "darwin" || !process.env.HOME) return null;
  return `${process.env.HOME}/Library/Application Support/Timefit`;
}

// --- the budget --------------------------------------------------------------
//
// A ceiling the app keeps for itself, in dollars. It is a convenience, not a
// guarantee, and the difference matters:
//
//   - It can only meter what it can price. A model with no published price is
//     allowed through and counted as unpriced, because refusing every model we
//     have no price for would break the offline stubs and any new id the
//     catalogue has not listed yet. The status line says when that happens.
//   - A call is checked before it starts, never mid-flight, so the last call
//     can carry the total slightly past the line. One judge call is a couple of
//     cents, so the overshoot is bounded by that.
//
// The ceiling that actually binds is the one set on the key at the vendor. This
// one stops a runaway loop; that one stops a stolen key.

const LEDGER = "spend.json";

const ledgerPath = () => {
  const dir = process.env.TIMEFIT_LEDGER_DIR ?? appSupportDir();
  return dir ? `${dir}/${LEDGER}` : null;
};

// null = no ceiling. 0 means "do not call anything".
export function budget() {
  const raw = process.env.TIMEFIT_BUDGET_USD;
  if (raw === undefined || raw === "") return 5;
  if (raw === "none" || raw === "off") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 5;
}

// total   — what we KNOW was spent, from published prices. Never a guess.
// assumed — what an unpriced call must be assumed to have cost, so the ceiling
//           can still see it. Kept apart from total because the two answer
//           different questions: total is reported to the writer, assumed is
//           only ever used to decide whether to stop.
const EMPTY = { total: 0, calls: 0, unpriced: 0, assumed: 0, since: null };

export function spent() {
  const f = ledgerPath();
  if (!f) return { ...EMPTY };
  try {
    const d = JSON.parse(readFileSync(f, "utf8"));
    return {
      total: Number(d.total) || 0,
      calls: Number(d.calls) || 0,
      unpriced: Number(d.unpriced) || 0,
      // A ledger written before this column existed reads as 0, which is the
      // truth about it: those calls were never charged against the ceiling.
      assumed: Number(d.assumed) || 0,
      since: d.since ?? null,
    };
  } catch {
    return { ...EMPTY };   // absent or unreadable — nothing has been spent
  }
}

// Zeroes the ledger in place rather than unlinking it, so the file keeps its
// 0600 mode and the writer can see the counter really did go back to nothing.
export function resetSpend() {
  const f = ledgerPath();
  if (!f) return;
  try { writeFileSync(f, JSON.stringify(EMPTY, null, 2) + "\n", { mode: 0o600 }); chmodSync(f, 0o600); }
  catch { /* nothing to reset */ }
}

function remember(cost, usage) {
  const f = ledgerPath();
  if (!f) return;
  const cur = spent();
  const next = {
    total: cur.total + (cost ?? 0),
    calls: cur.calls + 1,
    unpriced: cur.unpriced + (cost === null ? 1 : 0),
    assumed: cur.assumed + (cost === null ? assumedCostOf(usage) : 0),
    since: cur.since ?? new Date().toISOString(),
  };
  try { writeFileSync(f, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 }); chmodSync(f, 0o600); }
  catch { /* a ledger we cannot write is not a reason to lose the answer */ }
}

export class BudgetError extends Error {
  // spent is the figure the ceiling actually compared: known spend plus what
  // the unpriced calls had to be assumed to cost. assumed is broken out so the
  // message can say so, because "you have spent $5" and "you have spent $2 and
  // we cannot price the other $3" are different things to tell someone.
  constructor(spentUsd, budgetUsd, assumedUsd = 0) {
    super(`budget reached: $${spentUsd.toFixed(4)} of $${budgetUsd.toFixed(2)}`
      + (assumedUsd > 0 ? ` (assumed $${assumedUsd.toFixed(4)} of it)` : ""));
    this.name = "BudgetError";
    this.code = "BUDGET";
    this.spent = spentUsd;
    this.assumed = assumedUsd;
    this.budget = budgetUsd;
  }
}

// --- the call ----------------------------------------------------------------

// Set the first time parse() has to price a model the table does not know.
// One retry per process: when the endpoint is genuinely unreachable, retrying
// on every call would add a failing fetch to every judgement.
let triedRemotePrices = false;

// One client per vendor, not one in total: with the jobs split, consecutive
// calls go to different companies and a single memoised client would be rebuilt
// on every call.
const _clients = new Map();
export function resetClients() { _clients.clear(); }
export const resetClient = resetClients;   // old name, still imported elsewhere

async function client(p) {
  if (!_clients.has(p)) {
    if (COMPAT[p]) {
      const { default: OpenAI } = await import("openai");
      _clients.set(p, new OpenAI({
        apiKey: ENV[p].map((v) => process.env[v]).find(Boolean),
        baseURL: baseFor(p),
      }));
    } else if (p === "openai") {
      const { default: OpenAI } = await import("openai");
      _clients.set(p, new OpenAI());
    } else {
      const { default: Anthropic } = await import("@anthropic-ai/sdk");
      _clients.set(p, new Anthropic());
    }
  }
  return _clients.get(p);
}

// One shape in, one shape out, whoever answered.
//
//   { system, user, schema, effort, job }  ->  { data, usage, model }
//
// usage is normalised to uncached input / cache read / cache write / output,
// because the two vendors do not agree on what input_tokens means: Anthropic
// reports it net of the cache, OpenAI reports the total and breaks the cached
// part out. Costing them with one formula needs them counted the same way.
export async function parse({ system, user, schema, effort, job = "judge" }) {
  const cap = budget();
  if (cap !== null) {
    const soFar = spent();
    // total ALONE was the hole: an unpriced call added $0 here, so a run on a
    // model with no published price could spend without limit while the ledger
    // read zero. The ceiling now compares what we know plus what we must assume.
    if (soFar.total + soFar.assumed >= cap) {
      throw new BudgetError(soFar.total + soFar.assumed, cap, soFar.assumed);
    }
  }
  const m = model(job);
  const p = providerOf(m);
  const c = await client(p);
  const out = COMPAT[p]
    ? await parseChat(c, m, { system, user, schema, effort, extra: COMPAT[p].body })
    : p === "openai"
      ? await parseOpenAI(c, m, { system, user, schema, effort })
      : await parseAnthropic(c, m, { system, user, schema, effort });
  // The usage carries the model that produced it. With two models in one run
  // at different prices, a usage row costed against "the" model is wrong.
  const usage = { ...out.usage, model: m };
  // Before giving up on a figure, ask once for the published prices. The fetch
  // at startup is one-shot and can fail — a flaky network, a moved endpoint —
  // and when it does, every call in the run is costed blank and charged at the
  // pessimistic rate instead. Asking again here recovers the real number.
  if (cap !== null && !PRICE[m] && COMPAT[p] && !triedRemotePrices) {
    triedRemotePrices = true;
    await loadRemotePrices();
  }
  if (cap !== null) remember(costOf(usage, m), usage);
  return { ...out, model: m, usage };
}

async function parseAnthropic(c, m, { system, user, schema, effort }) {
  const { zodOutputFormat } = await import("@anthropic-ai/sdk/helpers/zod");
  const res = await c.messages.parse({
    model: m,
    max_tokens: 16000,
    // The system prompt is frozen and cached: the same bytes on every re-check,
    // so after the first call it reads at the cache rate. Volatile content (the
    // draft) goes in messages, after the breakpoint.
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral", ttl: "1h" } }],
    messages: [{ role: "user", content: user }],
    output_config: { effort, format: zodOutputFormat(schema) },
  });
  if (!res.parsed_output) throw new Error("모델 응답을 스키마로 읽지 못했다.");
  const u = res.usage ?? {};
  return {
    data: res.parsed_output,
    usage: {
      input: u.input_tokens ?? 0,          // already net of the cache
      cachedRead: u.cache_read_input_tokens ?? 0,
      cacheWrite: u.cache_creation_input_tokens ?? 0,
      output: u.output_tokens ?? 0,
    },
  };
}

async function parseOpenAI(c, m, { system, user, schema, effort }) {
  const { zodTextFormat } = await import("openai/helpers/zod");
  const res = await c.responses.parse({
    model: m,
    // The frozen half goes in `instructions`, the draft in `input`. OpenAI
    // caches long prefixes automatically, so there is no breakpoint to mark —
    // the split is the same, the cache_control is simply not ours to place.
    instructions: system,
    input: user,
    max_output_tokens: 16000,
    reasoning: { effort },
    text: { format: zodTextFormat(schema, "timefit") },
  });
  if (!res.output_parsed) {
    // A refusal, or a response cut short, arrives with nothing parsed. Say
    // which, so a truncated answer is not mistaken for a safety refusal.
    const why = res.status && res.status !== "completed"
      ? `${res.status}${res.incomplete_details?.reason ? ` (${res.incomplete_details.reason})` : ""}`
      : "거부 또는 스키마 불일치";
    throw new Error(`모델 응답을 스키마로 읽지 못했다 — ${why}`);
  }
  const u = res.usage ?? {};
  const cached = u.input_tokens_details?.cached_tokens ?? 0;
  return {
    data: res.output_parsed,
    usage: {
      // input_tokens is the total here, cached part included. Subtract it so
      // the two vendors' numbers mean the same thing downstream.
      input: Math.max(0, (u.input_tokens ?? 0) - cached),
      cachedRead: cached,
      cacheWrite: u.input_tokens_details?.cache_write_tokens ?? 0,
      output: u.output_tokens ?? 0,
    },
  };
}

async function parseChat(c, m, { system, user, schema, effort, extra }) {
  const { zodResponseFormat } = await import("openai/helpers/zod");
  const res = await c.chat.completions.parse({
    ...extra,
    model: m,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    // Unsupported fields are ignored rather than rejected on the compatibility
    // layer, so asking for low effort on a model without thinking is harmless.
    reasoning_effort: effort,
    response_format: zodResponseFormat(schema, "timefit"),
  });
  const choice = res.choices?.[0];
  const parsed = choice?.message?.parsed;
  if (!parsed) {
    // finish_reason "error" is OpenRouter reporting that the provider it routed
    // to failed; the reason lives in res.error. A model can also advertise
    // structured_outputs in the catalogue and still return prose — that shows
    // up as content the parser rejected, so include a little of it.
    const upstream = res.error?.message ?? res.error?.metadata?.raw;
    const raw = typeof choice?.message?.content === "string"
      ? choice.message.content.slice(0, 160).replace(/\s+/g, " ")
      : null;
    const why = choice?.message?.refusal
      ? `거부: ${choice.message.refusal}`
      : upstream
        ? `제공자 오류: ${String(upstream).slice(0, 200)}`
        : choice?.finish_reason && choice.finish_reason !== "stop"
          ? `finish_reason=${choice.finish_reason}${raw ? ` · 받은 것: ${raw}` : ""}`
          : `스키마 불일치${raw ? ` · 받은 것: ${raw}` : ""}`;
    throw new Error(`${m}: 모델 응답을 스키마로 읽지 못했다 — ${why}`);
  }
  const u = res.usage ?? {};
  const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    data: parsed,
    usage: {
      // prompt_tokens is the total, cached part included — same convention as
      // the responses endpoint, so subtract it the same way.
      input: Math.max(0, (u.prompt_tokens ?? 0) - cached),
      cachedRead: cached,
      cacheWrite: 0,
      output: u.completion_tokens ?? 0,
    },
  };
}

// --- cost --------------------------------------------------------------------
// Published prices per million tokens, for printing what a run cost. Only
// models listed here are priced; costOf returns null for anything else rather
// than inventing a number, because a wrong figure is worse than none.
//
// Anthropic writes to cache at a premium (2x input for the 1-hour TTL we use).
// OpenAI's automatic caching has no separate write charge, so cacheWrite is
// priced at the plain input rate there.
export const PRICE = {
  // Anthropic
  "claude-opus-5-5":   { input: 4, cachedRead: 0.2, cacheWrite: 8, output: 20 },
  "claude-sonnet-5-5": { input: 2, cachedRead: 0.1, cacheWrite: 4, output: 10 },
  // Up to 100K-token prompts. Timefit's longest is a fraction of that, so the
  // higher tier ($0.50/$2.50) cannot apply here.
  "claude-haiku-5-5":  { input: 0.1, cachedRead: 0.01, cacheWrite: 0.2, output: 0.5 },
  // OpenAI
  "gpt-5.5":        { input: 5, cachedRead: 0.5, cacheWrite: 5, output: 30 },
  "gpt-5.4":        { input: 2.5, cachedRead: 0.25, cacheWrite: 2.5, output: 15 },
  "gpt-5.4-mini":   { input: 0.75, cachedRead: 0.075, cacheWrite: 0.75, output: 4.5 },
  "gpt-5.4-nano":   { input: 0.2, cachedRead: 0.02, cacheWrite: 0.2, output: 1.25 },
  "gpt-5-mini":     { input: 0.25, cachedRead: 0.025, cacheWrite: 0.25, output: 2 },
  "gpt-5-nano":     { input: 0.05, cachedRead: 0.005, cacheWrite: 0.05, output: 0.4 },
  "gpt-6.1-terra":  { input: 1, cachedRead: 0.05, cacheWrite: 1, output: 5 },
  "gpt-6-luna":     { input: 0.1, cachedRead: 0.01, cacheWrite: 0.1, output: 0.5 },
};

// OpenRouter publishes every model's price, so for those there is no need to
// copy figures into this file and watch them go stale. Call this once before
// costing a run; without it, an OpenRouter model is simply unpriced, which the
// callers already report honestly.
export async function loadRemotePrices() {
  if (!Object.values(COMPAT).some((c) => c.base.includes("openrouter"))) return 0;
  let data;
  try {
    const res = await fetch("https://openrouter.ai/api/v1/models");
    if (!res.ok) return 0;
    ({ data } = await res.json());
  } catch {
    return 0;   // offline, or the endpoint moved: stay unpriced, do not guess
  }
  let n = 0;
  for (const row of data ?? []) {
    // Prices come as dollars per single token, in strings.
    const per = (x) => (x == null ? null : Number(x) * 1e6);
    const input = per(row.pricing?.prompt);
    const output = per(row.pricing?.completion);
    if (!Number.isFinite(input) || !Number.isFinite(output)) continue;
    const cachedRead = per(row.pricing?.input_cache_read);
    PRICE[row.id] = {
      input,
      output,
      cachedRead: Number.isFinite(cachedRead) ? cachedRead : input,
      cacheWrite: input,
    };
    n++;
  }
  return n;
}

// What an unpriced call is charged against the ceiling.
//
// This is NOT an estimate of the real price — it is a deliberate over-charge,
// set to the most expensive model in the table above, so that a model we have
// no figures for cannot turn out to have been dearer than we assumed. The rule
// that a wrong figure is worse than none still holds for what we REPORT: the
// money here goes into `assumed`, never into `total`, and the writer is shown
// the two apart.
export const ASSUMED = { input: 5, cachedRead: 0.5, cacheWrite: 5, output: 30 };

// A call that reported no tokens at all cannot be bounded from its usage, and
// treating it as free is how the ceiling went blind in the first place. Charge
// a flat floor instead, so a run making blind calls still reaches the ceiling.
const ASSUMED_FLOOR = 0.01;

export function assumedCostOf(usage) {
  const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  const u = {
    input: n(usage?.input), cachedRead: n(usage?.cachedRead),
    cacheWrite: n(usage?.cacheWrite), output: n(usage?.output),
  };
  if (!(u.input + u.cachedRead + u.cacheWrite + u.output)) return ASSUMED_FLOOR;
  return (
    u.input * ASSUMED.input +
    u.cachedRead * ASSUMED.cachedRead +
    u.cacheWrite * ASSUMED.cacheWrite +
    u.output * ASSUMED.output
  ) / 1e6;
}

export function costOf(usage, m = usage.model ?? _base) {
  const p = PRICE[m];
  if (!p) return null;
  return (
    usage.input * p.input +
    usage.cachedRead * p.cachedRead +
    usage.cacheWrite * p.cacheWrite +
    usage.output * p.output
  ) / 1e6;
}
