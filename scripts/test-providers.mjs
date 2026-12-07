#!/usr/bin/env node
// Does each provider still send what its vendor expects?
//
// Neither vendor's SDK is pinned to a version that cannot move, and both
// restructured their structured-output calls within the last year. A change
// there does not fail quietly in some corner — it fails on the one button that
// costs money, in front of an audience. So both paths are driven here against
// a local stub: no key, no network, no spend, and deterministic.
//
// What this proves: the endpoint, the schema translation, which half of the
// prompt is cacheable, that the draft never lands in the frozen half, and that
// two vendors' disagreeing token counts come out of lib/provider.mjs meaning
// the same thing. What it cannot prove is that the answers are any good.
//
//   npm run test:providers

import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// These calls go to a stub, but they go through parse(), which keeps the spend
// ledger — and the stub answers with real model names, so the suite would bill
// imaginary cents against the writer's real budget and eventually refuse to run
// their actual draft. Point the ledger at a temp directory before the first
// import that could touch it. Children inherit this.
process.env.TIMEFIT_LEDGER_DIR ??= mkdtempSync(join(tmpdir(), "timefit-test-ledger-"));

const ERA = { year: 1702, place: "제주", region: "조선" };
const DRAFT = "성냥을 켰다.";
// is_name 은 스키마의 필수 항목이다. 빠지면 두 vendor 의 파서가 다 거부한다 —
// 이 줄이 낡아서 test:providers 가 통째로 죽어 있었다.
const SPANS = { spans: [{ text: "성냥", category: "물건", why: "근대 공업 제품이다.", is_name: false }] };
const TERMS = {
  terms: [{
    term: "성냥", category: "물건", available_from: 1880,
    usage_from: null, usage_note: null,
    note: "조선에는 1880년대에 들어왔다.", confidence: "high",
  }],
};

let failures = 0;
const ok = (cond, label, detail = "") => {
  if (!cond) failures++;
  console.log(`  ${cond ? "통과" : "실패"}  ${label}${detail ? `  ${detail}` : ""}`);
};

// A stub that records what it was sent and answers in the vendor's own shape.
async function stub(reply) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      seen.push({ url: req.url, body: parsed });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(reply(parsed)));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { seen, port: server.address().port, close: () => server.close() };
}

const wantsSpans = (schema) => Object.keys(schema?.properties ?? {}).includes("spans");

// --- OpenAI ------------------------------------------------------------------
async function testOpenAI() {
  console.log("\nOpenAI (responses.parse)");
  const s = await stub((p) => ({
    id: "resp_stub", object: "response", created_at: 0, status: "completed",
    model: p.model,
    output: [{
      id: "msg_stub", type: "message", role: "assistant", status: "completed",
      content: [{
        type: "output_text",
        text: JSON.stringify(wantsSpans(p.text?.format?.schema) ? SPANS : TERMS),
        annotations: [],
      }],
    }],
    usage: {
      input_tokens: 1000,
      input_tokens_details: { cached_tokens: 200, cache_write_tokens: 0 },
      output_tokens: 300, output_tokens_details: { reasoning_tokens: 100 },
      total_tokens: 1300,
    },
    parallel_tool_calls: false, tool_choice: "auto", tools: [],
  }));

  process.env.OPENAI_API_KEY = "sk-proj-stub-not-a-real-key";
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${s.port}/v1`;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;

  const m = await import("../lib/model.mjs");
  m.setModel("gpt-5.5");
  ok(m.provider() === "openai", "모델 이름으로 회사를 고른다", `gpt-5.5 -> ${m.provider()}`);

  const spans = await m.findSpans(DRAFT, ERA);
  ok(spans.spans?.[0]?.text === "성냥", "findSpans 가 스키마대로 돌아온다");

  const terms = await m.adjudicate(["성냥"], ERA);
  ok(terms.terms?.[0]?.available_from === 1880, "adjudicate 가 연대를 돌려준다");

  // 1000 total - 200 cached = 800 billed at full rate.
  ok(spans.usage.input === 800 && spans.usage.cachedRead === 200,
     "input_tokens 에서 캐시분을 뺀다", JSON.stringify(spans.usage));
  // 800*5 + 200*0.5 + 300*30 = 13100
  ok(Math.abs(m.costOf(spans.usage) - 0.0131) < 1e-6, "gpt-5.5 비용이 맞다",
     `$${m.costOf(spans.usage).toFixed(4)}`);

  const [find, judge] = s.seen;
  ok(find.url === "/v1/responses", "엔드포인트", find.url);
  ok(find.body.text?.format?.type === "json_schema" && find.body.text.format.strict === true,
     "strict json_schema 로 보낸다");
  ok(find.body.text?.format?.schema?.additionalProperties === false,
     "additionalProperties: false (strict 가 요구한다)");
  ok(find.body.reasoning?.effort === "low" && judge.body.reasoning?.effort === "high",
     "추출은 low, 판정은 high", `${find.body.reasoning?.effort} / ${judge.body.reasoning?.effort}`);
  ok(!find.body.instructions.includes(DRAFT) && String(find.body.input).includes(DRAFT),
     "원고는 instructions 가 아니라 input 에 있다");

  s.close();
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_BASE_URL;
}

// --- Gemini (OpenAI-shaped chat.completions) --------------------------------
async function testGemini() {
  console.log("\nGemini (chat.completions.parse)");
  const s = await stub((p) => ({
    id: "x", object: "chat.completion", created: 0, model: p.model,
    choices: [{
      index: 0,
      message: {
        role: "assistant", refusal: null,
        content: JSON.stringify(
          wantsSpans(p.response_format?.json_schema?.schema) ? SPANS : TERMS,
        ),
      },
      finish_reason: "stop", logprobs: null,
    }],
    usage: {
      prompt_tokens: 1000, completion_tokens: 300, total_tokens: 1300,
      prompt_tokens_details: { cached_tokens: 200 },
    },
  }));

  process.env.GEMINI_API_KEY = "AIzaSy" + "x".repeat(33);
  process.env.TIMEFIT_BASE_URL_GEMINI = `http://127.0.0.1:${s.port}/v1beta/openai/`;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  delete process.env.OPENAI_API_KEY;

  const m = await import("../lib/model.mjs");
  m.setModel("gemini-flash-latest");
  ok(m.provider() === "gemini", "모델 이름으로 회사를 고른다",
     `gemini-flash-latest -> ${m.provider()}`);
  ok(m.hasCredentials(), "AI Studio 키를 읽는다");

  const spans = await m.findSpans(DRAFT, ERA);
  ok(spans.spans?.[0]?.text === "성냥", "findSpans 가 스키마대로 돌아온다");

  const terms = await m.adjudicate(["성냥"], ERA);
  ok(terms.terms?.[0]?.available_from === 1880, "adjudicate 가 연대를 돌려준다");

  ok(spans.usage.input === 800 && spans.usage.cachedRead === 200,
     "prompt_tokens 에서 캐시분을 뺀다", JSON.stringify(spans.usage));
  ok(m.costOf(spans.usage) === null,
     "공시 가격이 없으면 숫자를 만들지 않는다", String(m.costOf(spans.usage)));

  const [find, judge] = s.seen;
  ok(find.url === "/v1beta/openai/chat/completions", "엔드포인트", find.url);
  ok(find.body.response_format?.type === "json_schema" &&
     find.body.response_format.json_schema.strict === true,
     "strict json_schema 로 보낸다");
  ok(find.body.reasoning_effort === "low" && judge.body.reasoning_effort === "high",
     "추출은 low, 판정은 high",
     `${find.body.reasoning_effort} / ${judge.body.reasoning_effort}`);
  ok(!find.body.messages[0].content.includes(DRAFT) &&
     find.body.messages[1].content.includes(DRAFT),
     "원고는 system 이 아니라 user 에 있다");

  s.close();
  delete process.env.GEMINI_API_KEY;
  delete process.env.TIMEFIT_BASE_URL_GEMINI;
}

// --- Anthropic ---------------------------------------------------------------
async function testAnthropic() {
  console.log("\nAnthropic (messages.parse)");
  const s = await stub((p) => ({
    id: "msg_stub", type: "message", role: "assistant", model: p.model,
    content: [{
      type: "text",
      text: JSON.stringify(wantsSpans(p.output_config?.format?.schema) ? SPANS : TERMS),
    }],
    stop_reason: "end_turn", stop_sequence: null,
    usage: {
      input_tokens: 800, output_tokens: 300,
      cache_read_input_tokens: 200, cache_creation_input_tokens: 50,
    },
  }));

  process.env.ANTHROPIC_API_KEY = "sk-ant-stub-not-a-real-key";
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${s.port}`;

  const m = await import("../lib/model.mjs");
  m.setModel("claude-opus-5-5");
  ok(m.provider() === "anthropic", "모델 이름으로 회사를 고른다",
     `claude-opus-5-5 -> ${m.provider()}`);

  const spans = await m.findSpans(DRAFT, ERA);
  ok(spans.spans?.[0]?.text === "성냥", "findSpans 가 스키마대로 돌아온다");

  const terms = await m.adjudicate(["성냥"], ERA);
  ok(terms.terms?.[0]?.available_from === 1880, "adjudicate 가 연대를 돌려준다");

  ok(spans.usage.input === 800 && spans.usage.cachedRead === 200 && spans.usage.cacheWrite === 50,
     "input_tokens 는 이미 캐시를 뺀 수다", JSON.stringify(spans.usage));
  // 800*4 + 200*0.2 + 50*8 + 300*20 = 9640
  ok(Math.abs(m.costOf(spans.usage) - 0.00964) < 1e-6, "claude-opus-5-5 비용이 맞다",
     `$${m.costOf(spans.usage).toFixed(5)}`);

  const [find, judge] = s.seen;
  ok(find.url === "/v1/messages", "엔드포인트", find.url);
  ok(find.body.system?.[0]?.cache_control?.ttl === "1h",
     "굳은 쪽에만 캐시 표시를 붙인다");
  ok(find.body.output_config?.format?.type === "json_schema",
     "json_schema 로 보낸다");
  ok(find.body.output_config?.effort === "low" && judge.body.output_config?.effort === "high",
     "추출은 low, 판정은 high", `${find.body.output_config?.effort} / ${judge.body.output_config?.effort}`);
  ok(!find.body.system[0].text.includes(DRAFT) &&
     JSON.stringify(find.body.messages).includes(DRAFT),
     "원고는 system 이 아니라 messages 에 있다");

  s.close();
}

// Each provider gets its own child process: both SDKs read their key and base
// URL from the environment at construction, and lib/provider.mjs memoises the
// client, so running them in one process would test the leftovers of the first.
const which = process.argv[2];
if (which === "openai") { await testOpenAI(); process.exit(failures ? 1 : 0); }
if (which === "gemini") { await testGemini(); process.exit(failures ? 1 : 0); }
if (which === "anthropic") { await testAnthropic(); process.exit(failures ? 1 : 0); }

const { spawnSync } = await import("node:child_process");
const self = new URL(import.meta.url).pathname;
let bad = 0;
for (const p of ["openai", "gemini", "anthropic"]) {
  const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", self, p], {
    stdio: "inherit",
  });
  if (r.status !== 0) bad++;
}
console.log(bad ? `\n  ${bad}개 provider 실패\n` : "\n  3/3 provider 통과 (키 없이, 비용 0)\n");
process.exit(bad ? 1 : 0);
