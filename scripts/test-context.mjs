// 문장이 낱말을 변호하는가.
//
// 1441년 경복궁 장면(이광수 『단종애사』)에서 나온 결함이다. 연대만 보면 맞는
// 지적이 문장을 읽으면 틀린 지적이 되는 두 경우가 한 대문에 같이 있었다:
//
//   장차 단종 대왕이 되실 아기시었다.          — 묘호는 1698년, 그러나 「장차」
//   지금부터 사백 구십년 전 … 한글과 음악과    — 한글은 1443년, 그러나 1929년의
//   시표(時表)를 지으시기로 유명하신 세종대왕      화자가 하는 말
//
// 두 낱말 다 빨간 ✕ 가 그였다. 고친 뒤에는 밑줄은 남고 판정만 모름으로 내려간다.
// 지우지 않는 이유는 lib/context.mjs 머리말에 있다.

import { sentenceAt, frameOf, frameFor } from "../lib/context.mjs";
import { loadLexicon } from "../lib/lexicon.mjs";
import { checkScene } from "../lib/check.mjs";

let pass = 0;
let fail = 0;
const eq = (got, want, label) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "통과" : "실패"}  ${label}${ok ? "" : `\n          기대 ${JSON.stringify(want)} / 나옴 ${JSON.stringify(got)}`}`);
};

// 『단종애사』 제1편 도입부를 그대로 옮긴 것. 실제 본문이어야 경계가 의미 있다.
const 도입 =
  "지금부터 사백 구십년 전 조선을, 가장 잘 사랑하시고 한글과 음악과 시표(時表)를 " +
  "지으시기로 유명하신 세종대왕(世宗大王) 이십삼년 칠월 이십삼일. 이날에 경복궁 안 " +
  "자선당에서 큰 슬픔의 주인 될 이가 탄생하시니 그는 세종대왕의 맏손자님이시고, " +
  "장차 단종 대왕이 되실 아기시었다. 왕은 연꽃을 보시면서도 기별이 오기를 고대하시었다.";

const at = (needle) => {
  const i = 도입.indexOf(needle);
  if (i === -1) throw new Error(`본문에 '${needle}' 이 없다`);
  return sentenceAt(도입, i, i + needle.length);
};

console.log("\n문장 자르기");
eq(at("한글").text.startsWith("지금부터"), true, "한글이 든 문장은 「지금부터」로 시작한다");
eq(at("한글").text.endsWith("이십삼일."), true, "그 문장은 마침표까지만이다");
eq(at("단종 대왕").text.startsWith("이날에"), true, "다음 문장은 앞 문장을 물고 오지 않는다");
eq(at("단종 대왕").text.endsWith("아기시었다."), true, "그 문장도 마침표에서 끝난다");
eq(at("연꽃").text, "왕은 연꽃을 보시면서도 기별이 오기를 고대하시었다.", "마지막 문장");

console.log("\n단서 찾기");
eq(frameOf(at("단종 대왕").text), { kind: "미래", cue: "장차" }, "「장차 … 되실」은 뒷날이다");
eq(frameOf(at("한글").text), { kind: "화자", cue: "지금부터" }, "「지금부터 … 전」은 화자의 현재다");
eq(frameOf(at("연꽃").text), null, "평범한 문장은 아무 말도 하지 않는다");

console.log("\n단서가 아닌 것");
eq(frameOf("지금 가자."), null, "「지금」 하나로는 안 된다 — 대사에 너무 흔하다");
eq(frameOf("뒤에 선 사람이 말했다."), null, "「뒤에」만으로는 안 된다");
eq(frameOf("훗날 사람들은 그것을 다르게 불렀다."), { kind: "미래", cue: "훗날" }, "훗날도 센다");
eq(frameOf("그 시절에는 성냥이 아직 없었다."), { kind: "부재", cue: "아직 없었" }, "없다고 쓴 문장");

console.log("\n영어");
eq(frameOf("The boy who would become king was born that morning."),
  { kind: "미래", cue: "would become" }, "would become");
eq(frameOf("There was no telephone in the house."),
  { kind: "부재", cue: "There was no" }, "there was no");
eq(frameOf("He put the letter on the table."), null, "평범한 영어 문장");

console.log("\n판정까지 — 사전이 확실히 아는 낱말로");
const lex = await loadLexicon();
const 빈캐시 = { term: () => null, spans: () => null, saveTerm() {}, saveSpans() {} };
const era = { year: 1441, place: "경복궁", region: "조선" };
const run = async (text) => (await checkScene({ text, era, lex, cache: 빈캐시 })).findings;

const 민낯 = await run("부엌에서 고춧가루를 넣었다.");
eq(민낯.length, 1, "고춧가루는 1441년에 걸린다");
eq(민낯[0].verdict, "그때 없다", "문장이 변호하지 않으면 그대로 그때 없다");
eq(민낯[0].frame, undefined, "변호가 없으면 표시도 없다");

const 변호 = await run("장차 고춧가루를 넣게 될 음식이었다.");
eq(변호.length, 1, "낱말은 그대로 남는다 — 지우지 않는다");
eq(변호[0].verdict, "모름", "판정만 내려간다");
eq(변호[0].frame, "미래", "왜 내려갔는지 남는다");
eq(변호[0].was, "그때 없다", "원래 판정도 남는다");
eq(변호[0].entry?.available_from, 1600, "연대는 그대로 들고 있다");
eq(/장차/.test(변호[0].근거), true, "근거가 단서를 가리킨다");
eq(변호[0].근거.endsWith(민낯[0].근거), true, "원래 근거를 뒤에 그대로 달고 있다");

console.log(`\n  ${pass}/${pass + fail} 통과\n`);
process.exit(fail ? 1 : 0);
