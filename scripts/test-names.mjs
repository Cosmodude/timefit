// 이름은 사전에 있는 것만 판단한다.
//
// 추출기는 눈에 보이는 고유명사를 전부 돌려준다. 그 대부분은 등장인물이다 —
// Mr. Bennet, Mrs. Long, Casca, Cinna. 셰익스피어의 경우에는 대사 앞에 붙은
// 화자 이름이라 본문 문장조차 아니다. 이것들은 연대를 찾을 데가 없는데도
// 물건 판정으로 흘러가서 「모름」을 받아 왔고, 『단종애사』에서는 성삼문에게
// 「그때 없다」가 그였다 — 그 장면 안에 서 있는 사람이다.
//
// 그래서 사람 범주의 낱말은 인물 사전이 아는 것만 판정하고, 모르는 이름은
// 판단하지 않았다고 따로 적어 돌려준다. 밑줄은 긋지 않는다.

import { loadLexicon } from "../lib/lexicon.mjs";
import { checkScene } from "../lib/check.mjs";

let pass = 0;
let fail = 0;
const eq = (got, want, label) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "통과" : "실패"}  ${label}${ok ? "" : `\n          기대 ${JSON.stringify(want)} / 나옴 ${JSON.stringify(got)}`}`);
};

const lex = await loadLexicon();
const era = { year: 1441, place: "경복궁", region: "조선" };
const text = "성삼문이 고춧가루를 보았다. 궁녀와 Mr. Bennet도 같이 보았다.";

// 추출 결과도 연대도 캐시에서 돌려주는 척한다. 모델도 돈도 쓰지 않고 모델 경로를
// 그대로 지나간다 — 이 규칙은 추출된 범주와 is_name 에만 달려 있기 때문이다.
// 이름으로 걸러진 낱말은 이 캐시에 닿기 전에 빠지므로, 캐시가 전부 답한다는 것이
// 곧 「빠진 것만 빠졌다」는 뜻이 된다.
const 가짜캐시 = (spans) => ({
  spans: () => spans,
  term: (_region, t) => ({
    term: t, category: "일", available_from: 0,
    usage_from: null, usage_note: null,
    note: "테스트 캐시", confidence: "high", model: "테스트",
  }),
  saveSpans() {},
  saveTerm() {},
});

const run = (spans) => checkScene({
  text, era, lex, cache: 가짜캐시(spans), sceneFile: "x.txt", useModel: true,
});

console.log("\n모르는 이름");
const r = await run([
  { text: "Mr. Bennet", category: "사람", is_name: true, why: "등장인물" },
  { text: "성삼문", category: "사람", is_name: true, why: "실존 인물" },
  { text: "궁녀", category: "사람", is_name: false, why: "신분" },
  { text: "고춧가루", category: "음식", is_name: false, why: "전래 작물" },
]);
const term = (t) => r.findings.find((f) => f.term === t);

eq(r.unjudged, ["Mr. Bennet"], "모르는 이름 하나만 판단에서 뺀다");
eq(term("Mr. Bennet"), undefined, "밑줄이 될 자리를 아예 만들지 않는다");

console.log("\n사전에 있는 이름");
eq(term("성삼문")?.verdict, "적합", "성삼문은 1441년 경복궁에 있었다");
eq(term("성삼문")?.origin, "lexicon", "인물 사전이 답했다");
eq(r.unjudged.includes("성삼문"), false, "아는 이름은 판단한다");

console.log("\n사람이 아닌 것은 그대로다");
eq(term("고춧가루")?.verdict, "그때 없다", "음식은 전과 같이 걸린다");

console.log("\n신분은 이름이 아니다 — 입을 막지 않는다");
eq(r.unjudged.includes("궁녀"), false, "궁녀는 사람 범주지만 이름이 아니다");

console.log("\n사람 범주라도 사전이 알면 판정한다 — 범주만으로 입을 막지 않는다");
const r2 = await run([{ text: "성삼문", category: "사람", is_name: true, why: "" }]);
eq(r2.unjudged, [], "뺄 것이 없다");
eq(r2.findings.find((f) => f.term === "성삼문")?.verdict, "적합", "그대로 적합");

console.log("\nis_name 이 없는 옛 추출 결과는 아무것도 빼지 않는다 — 빠진 값이 침묵을 만들면 안 된다");
const r4 = await run([{ text: "Mr. Bennet", category: "사람", why: "옛 캐시" }]);
eq(r4.unjudged, [], "is_name 이 없으면 전처럼 판정으로 간다");

console.log("\n사전만 볼 때는 범주가 없으니 아무것도 빠지지 않는다");
const r3 = await checkScene({ text, era, lex, cache: 가짜캐시(null) });
eq(r3.unjudged, [], "사전만 경로는 영향이 없다");
eq(r3.findings.find((f) => f.term === "고춧가루")?.verdict, "그때 없다", "판정도 그대로");

console.log(`\n  ${pass}/${pass + fail} 통과\n`);
process.exit(fail ? 1 : 0);
