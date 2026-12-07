// Two languages, one table. The interface switches; the evidence does not.
//
// A deliberate line runs through this file. Everything the *app* says — labels,
// buttons, counts — is translated. Everything the *sources* say is not: the
// 근거 line under each finding is quoted from 한국민족문화대백과사전, 조선왕조실록
// and the like, or written by the model about a Korean manuscript. Rendering a
// citation in English would mean paraphrasing a source the writer may need to
// check, so those stay in the language they were written in.

export const LANGS = ["ko", "en"];

const KEY = "timefit.lang";

export function savedLang() {
  try {
    const v = localStorage.getItem(KEY);
    return LANGS.includes(v) ? v : "ko";
  } catch {
    return "ko"; // private window, blocked storage — Korean is the default
  }
}

export function saveLang(lang) {
  try { localStorage.setItem(KEY, lang); } catch { /* not worth failing over */ }
}

// The three verdicts. 그때 없다 covers both "did not exist yet" and "was already
// dead", so the English has to be as neutral: "Not then", not "Not yet".
// "ok" is the one verdict that was never translated — it leaked the internal
// value into the panel, where it sat next to three Korean labels and read like
// a different kind of thing. It is not: it is the fourth outcome, and the
// writer's word for it is 통과.
const VERDICT = {
  ko: { "그때 없다": "그때 없다", "모름": "모름", "적합": "적합", ok: "통과" },
  en: { "그때 없다": "Not then", "모름": "Unsure", "적합": "Fits", ok: "Passed" },
};

const CATEGORY = {
  음식: "food", 물건: "object", 가구: "furniture",
  무기: "weapon", 옷: "clothing", 일: "work", 사람: "person",
  건물: "building",
};

const AXIS = { 장소: "place", 시간: "time", 쓰임: "usage" };

// Why an underline was softened: the sentence itself put the word outside
// the scene's present. See lib/context.mjs.
const FRAME = {
  ko: { 미래: "뒷날", 화자: "화자의 현재", 부재: "없다고 씀" },
  en: { 미래: "later", 화자: "narrator now", 부재: "said absent" },
};

const REGION = { 조선: "Joseon", 러시아: "Russia", 미국: "USA", 유럽: "Europe" };

const KEYSOURCE = { ko: { 파일: "파일", 환경변수: "환경변수" }, en: { 파일: "file", 환경변수: "env" } };

const T = {
  ko: {
    year: "해", place: "곳", region: "지역",
    error: "오류", reading: "보는 중",
    counts: (shown, all) => `표시 ${shown}곳 / 검출 ${all}곳`,
    nothing: "문제를 찾지 못했다.",
    passed: (n) => ` ${n}개를 보고 넘겼다.`,
    modelGuess: "모델 추정", verify: "확인 필요", disputed: "정설 없음",
    keyPlaceholder: "sk-ant-… / sk-… / sk-or-…  (내 키를 쓴다)",
    save: "저장", clear: "지우기",
    keySaved: (tail, provider, source) => `키 ••••${tail} · ${provider} · ${source}`,
    deepBusy: "모델이 읽는 중…", deepAgain: "모델로 다시 보기", deepRun: "모델로 더 보기",
    fixture: " (고정값)",
    beyond: (n) => `사전 밖 ${n}개`,
    fromCache: " · 캐시에서 — 비용 0",
    fromFixture: " · 고정값으로 — 비용 0",
    tokens: (i, o, c, cost) =>
      ` · 입력 ${i} · 출력 ${o}${c ? ` · 캐시 ${c}` : ""}${cost}`,
    showAll: "통과한 것도 보기",
    spend: (used, cap) => ` · 쓴 돈 $${used} / $${cap}`,
    // 전에는 「못 센다」였다. 이제는 센다 — 가장 비싼 값으로 어림해서 한도에
    // 올린다. 아는 돈과 어림한 돈을 따로 보여 주는 것이 핵심이다.
    spendUnpriced: (n, assumed) => ` (값 모르는 호출 ${n}개는 $${assumed} 로 어림)`,
    // 고치기 전에 쌓인 호출들. 그때는 정말로 한도에 올라가지 않았으므로
    // 어림값 $0 을 보여 주는 대신 세지 못했다고 말하는 것이 사실이다.
    spendUncounted: (n) => ` (값 모르는 호출 ${n}개는 세지 못했다)`,
    status: (things, regions, tail) => `사전 ${things}개 · ${regions} · ${tail}`,
    lexiconOnly: "사전만 (자격증명 없음)",
    noServer: (msg) => `서버에 닿지 못했다: ${msg}`,
    langLabel: "EN", langTitle: "Switch to English",
  },
  en: {
    year: "Year", place: "Place", region: "Region",
    error: "Error", reading: "Reading",
    counts: (shown, all) => `${shown} shown / ${all} checked`,
    nothing: "Nothing to flag.",
    passed: (n) => ` Looked at ${n} and let them pass.`,
    modelGuess: "model guess", verify: "check this", disputed: "disputed",
    keyPlaceholder: "sk-ant-… / sk-… / sk-or-…  (your own key)",
    save: "Save", clear: "Clear",
    keySaved: (tail, provider, source) => `key ••••${tail} · ${provider} · ${source}`,
    deepBusy: "Model is reading…", deepAgain: "Run the model again", deepRun: "Ask the model",
    fixture: " (fixture)",
    beyond: (n) => `${n} beyond the lexicon`,
    fromCache: " · from cache — $0",
    fromFixture: " · from fixture — $0",
    tokens: (i, o, c, cost) =>
      ` · in ${i} · out ${o}${c ? ` · cached ${c}` : ""}${cost}`,
    showAll: "Show what passed",
    spend: (used, cap) => ` · spent $${used} / $${cap}`,
    spendUnpriced: (n, assumed) => ` (${n} unpriced call(s), assumed $${assumed})`,
    spendUncounted: (n) => ` (${n} unpriced call(s), never counted)`,
    status: (things, regions, tail) => `${things} entries · ${regions} · ${tail}`,
    lexiconOnly: "lexicon only (no credentials)",
    noServer: (msg) => `Could not reach the server: ${msg}`,
    langLabel: "한", langTitle: "한국어로 바꾸기",
  },
};

// One object per language, with the lookups folded in. A missing key returns
// the original string rather than blank — an untranslated label is a small
// wart, an empty one is a bug the writer has to report.
export function strings(lang) {
  const L = T[lang] ?? T.ko;
  return {
    ...L,
    lang,
    verdict: (v) => VERDICT[lang]?.[v] ?? v,
    category: (c) => (lang === "en" ? CATEGORY[c] ?? c : c),
    axis: (a) => (lang === "en" ? AXIS[a] ?? a : a),
    frame: (f) => FRAME[lang]?.[f] ?? f,
    regionName: (r) => (lang === "en" ? REGION[r] ?? r : r),
    keySource: (s) => KEYSOURCE[lang]?.[s] ?? s,
    num: (x) => x.toLocaleString(lang === "en" ? "en-US" : "ko-KR"),
  };
}
