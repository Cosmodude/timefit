// The two jobs that genuinely need a model, and nothing else.
//
//   findSpans(text, era)   — "어떤 명사구가 시대에 민감한가" (the lexicon cannot do this)
//   adjudicate(terms, era) — dates for terms the lexicon has never seen
//
// Note what adjudicate returns: DATES, not verdicts. The judging stays in
// lib/judge.mjs. The model's output is a lexicon row — cacheable, reviewable,
// and promotable into overrides.json once a human has checked it.
//
// Which company serves the model lives in lib/provider.mjs. Nothing in this
// file knows, which is the point: swap the vendor and the prompts, schemas and
// everything downstream stay as they are.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import { ROOT } from "./lexicon.mjs";
import { parse, model } from "./provider.mjs";

// Re-exported so callers import one module, not two, for the common things.
export {
  model, provider, providerOf, setModel, defaultModelFor, isPinned, split,
  hasCredentials, missingCredentials, providersInUse, credentialTail,
  detectProvider, installKey, clearKey, keyFileFor, useSavedKey,
  resetClient, resetClients, costOf, loadRemotePrices, PRICE, JOBS,
  budget, spent, resetSpend, BudgetError,
} from "./provider.mjs";

const CATEGORIES = ["일", "사람", "옷", "무기", "가구", "물건", "음식"];

// Every field is present and nullable rather than optional: both vendors'
// strict schema modes reject optional keys.
const SpansSchema = z.object({
  spans: z.array(
    z.object({
      text: z.string().describe("본문에 그대로 나오는 표현. 조사는 빼고 명사만."),
      category: z.enum(CATEGORIES),
      // 사람 범주는 두 가지가 섞인다 — 이름(성삼문, Mr. Bennet)과 신분·호칭
      // (궁녀, 상궁, 세자빈). 둘은 다루는 길이 다르다. 이름은 인물 사전이
      // 아는 것만 판정하고, 신분은 물건처럼 연대를 본다. 문법으로 답할 수
      // 있는 질문이라 추출 단계에서 묻는 것이 맞다.
      is_name: z.boolean().describe("한 사람을 가리키는 고유한 이름이면 true. 신분·관직·호칭 같은 보통명사면 false. 사람 범주가 아니면 false."),
      why: z.string().describe("왜 시대에 민감한지 한 문장."),
    }),
  ),
});

const VerdictsSchema = z.object({
  terms: z.array(
    z.object({
      term: z.string(),
      category: z.enum(CATEGORIES),
      available_from: z.number().int().nullable().describe("그 지역에서 확인되는 가장 이른 해. 모르면 null."),
      usage_from: z.number().int().nullable().describe("물건은 있었으나 이 쓰임새가 나중이면 그 해. 없으면 null."),
      usage_note: z.string().nullable(),
      note: z.string().describe("근거. 작가에게 그대로 보여 줄 문장."),
      confidence: z.enum(["high", "medium", "low"]),
    }),
  ),
});

const FIND_SYSTEM = `당신은 역사소설 교정을 돕는다. 할 일은 판정이 아니라 추출이다.

주어진 글에서 **그 시대에 있었는지 따져 볼 만한 명사**를 모두 뽑는다. 다음을 본다:
일(사건·제도), 사람(실존 인물 이름), 옷, 무기, 가구, 물건, 음식.

규칙:
- 본문에 나온 표현을 그대로 쓴다. 조사와 어미는 뺀다. ("커피를" -> "커피")
- 시대와 무관한 낱말은 뽑지 않는다. 바람, 아침, 생각, 소리 같은 것.
- 판정하지 않는다. 연대를 적지 않는다. 뽑기만 한다.
- 애매하면 뽑는다. 뽑힌 것은 뒤에서 걸러진다.
- 재래 기물이라도 시대에 민감할 수 있으면 뽑는다.
- **이름과 신분을 가른다.** 성삼문·Mr. Bennet 처럼 한 사람을 가리키는 고유한
  이름이면 is_name 을 true 로, 궁녀·상궁·세자빈·학사처럼 신분이나 호칭을
  가리키는 보통명사면 false 로 둔다. 신분은 시대를 드러내므로(순사, 아전)
  반드시 뽑되 이름으로 세지 않는다.
- 희곡의 대사 앞에 붙은 화자 이름(CASCA, BRUTUS)은 본문 문장이 아니다. 그래도
  뽑히면 is_name 은 true 다.`;

const JUDGE_SYSTEM = `당신은 물질문화의 연대를 정리한다. 역사소설 교정 도구에 들어갈 자료를 만든다.
지역은 장면마다 주어진다. 조선일 때도 있고 러시아·미국·유럽일 때도 있다. 주어진 지역으로 답한다.

낱말마다 다음을 채운다:
- available_from: **그 장면의 지역에서** 그 물건·제도가 확인되는 가장 이른 해. 발명 연도가 아니라 **그 지역 전래·보급 연도**다.
- usage_from: 물건은 더 전부터 있었으나 특정 쓰임새나 계층에서 쓰인 것이 나중이라면 그 해. 아니면 null.
- note: 근거를 한두 문장으로. 작가가 그대로 읽을 문장이다.
- confidence: 자료가 확실하면 high, 통설이면 medium, 정설이 없으면 low.

0과 null은 서로 다르다. 이 둘을 섞으면 도구가 망가진다:
- **0 = 들어온 적이 없다. 원래 거기 있었다.** 그 지역의 재래 기물, 관청·관직·제도, 땅 이름과 물길, 늘 먹던 음식, 군졸·아전 같은 신분. 1702년 제주의 동헌과 포구는 0이다.
- **null = 연대를 모른다.** 외래 문물인데 전래 시점을 확인할 수 없을 때만 쓴다.
null은 작가의 글에 '모름' 밑줄을 긋는다. 원래 있던 것에 null을 적으면 맞게 쓴 문장이 틀린 것처럼 보인다. 그쪽이 놓치는 것보다 나쁘다.

건물은 둘로 나눈다. 섞으면 맞게 쓴 문장에 밑줄이 그인다:
- **종류와 재료는 0이다.** 전각, 기와, 담장, 박석, 주춧돌처럼 무엇으로 지었고 어떤 갈래인지를 가리키는 말은 그 지역의 재래 기물이다.
- **이름이 붙은 한 채는 연대를 적는다.** 흥천사, 근정전처럼 특정 건물을 가리키면 창건 연도를 쓰고, 모르면 null로 둔다. 이쪽은 실제로 틀릴 수 있다 — 1441년 장면의 내불당처럼.

규칙:
- 외래 문물인데 **모르면 available_from을 null로 둔다.** 추측한 연도를 적는 것이 가장 나쁘다.
- 같은 물건도 지역마다 연대가 다르다. 성냥은 러시아 1830년, 조선 1880년, 미국 1826년이다. 반드시 그 지역 기준으로 답한다.
- 자료가 엇갈리면 **가장 이른 연대**를 쓰고 confidence를 low로 둔다. 조용히 넘기는 쪽이 틀린 지적보다 낫다.
- 실존 인물은 여기서 다루지 않는다.`;

// ---------------------------------------------------------------------------
// Offline mode: no credentials, no network. Keeps the pipeline testable and
// gives the demo a fallback that cannot fail on stage.
// ---------------------------------------------------------------------------
async function offline() {
  return JSON.parse(await readFile(join(ROOT, "data/fixtures/offline.json"), "utf8"));
}

export const sceneHash = (text, era) =>
  createHash("sha256").update(`${era.year}|${era.place}|${era.region}|${text}`).digest("hex").slice(0, 16);

export async function findSpans(text, era, { sceneFile, useOffline } = {}) {
  if (useOffline) {
    const f = await offline();
    const key = sceneFile ? basename(sceneFile) : "";
    const spans = f.spans[key];
    // No fixture for this scene. Offline mode cannot invent an extraction, so
    // say so and let the caller fall back to the lexicon rather than pretend.
    if (!spans) return { spans: null, usage: null, offline: true, unavailable: true };
    return { spans, usage: null, offline: true };
  }
  const { data, usage } = await parse({
    system: FIND_SYSTEM,
    user: `해: ${era.year}\n곳: ${era.place}\n지역: ${era.region}\n\n--- 본문 ---\n${text}`,
    schema: SpansSchema,
    effort: "low", // extraction, not judgement
    job: "find",
  });
  return { spans: data.spans, usage, offline: false };
}

export async function adjudicate(terms, era, { useOffline } = {}) {
  if (!terms.length) return { terms: [], usage: null, offline: Boolean(useOffline) };
  if (useOffline) {
    const f = await offline();
    return {
      terms: terms.map((t) => f.terms[t] ?? { term: t, category: "물건", available_from: null, usage_from: null, usage_note: null, note: "오프라인 고정값에 없다.", confidence: "low" }),
      usage: null,
      offline: true,
    };
  }
  // One call for the whole batch, never one per term.
  const { data, usage } = await parse({
    system: JUDGE_SYSTEM,
    user: `장면의 해: ${era.year}, 곳: ${era.place}, 지역: ${era.region}\n\n다음 낱말의 연대를 채워라:\n${terms.map((t) => `- ${t}`).join("\n")}`,
    schema: VerdictsSchema,
    effort: "high", // knowledge recall; this is where being right matters
    job: "judge",
  });
  return { terms: data.terms, usage, offline: false };
}
