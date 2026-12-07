// 한국어 합성어가 사전에 닿는지 본다.
//
// 1441년 경복궁 장면(이광수 『단종애사』에 심은 오류)에서 드러난 결함이다.
// 원고가 "고춧가루"라고 쓰면 고추 + 가루의 사이시옷 때문에 추(U+CD94)가
// 춧(U+CD27)으로 바뀐다. 글자가 다르니 indexOf("고추")도, thingByKey 조회도
// 이것을 못 본다. 고쳐지기 전에는 밑줄이 아예 그어지지 않았고, 고추에 매긴
// 1600년도 적용되지 않았다 — 낱말은 모델에게 넘어가 추측으로 돌아왔다.

import { addSiot, dropSiot, baseForms, occurrences, loadLexicon, judgeSpan } from "../lib/lexicon.mjs";

let pass = 0;
let fail = 0;
const eq = (got, want, label) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "통과" : "실패"}  ${label}${ok ? "" : `\n          기대 ${JSON.stringify(want)} / 나옴 ${JSON.stringify(got)}`}`);
};

console.log("\n사이시옷 붙이기·떼기");
eq(addSiot("고추"), "고춧", "고추 -> 고춧");
eq(addSiot("담배"), "담뱃", "담배 -> 담뱃");
eq(addSiot("볼펜"), null, "받침 있는 낱말에는 붙지 않는다");
eq(addSiot("nylon"), null, "한글이 아니면 붙지 않는다");
eq(dropSiot("고춧"), "고추", "고춧 -> 고추");
eq(dropSiot("고추"), null, "뗄 ㅅ이 없다");

console.log("\n사전에서 찾을 꼴");
eq(baseForms("고춧가루").includes("고추"), true, "고춧가루는 고추로 내려간다");
eq(baseForms("담뱃대").includes("담배"), true, "담뱃대는 담배로 내려간다");
eq(baseForms("나일론 외투").includes("나일론"), true, "띄어쓴 머리말도 찾는다");
eq(baseForms("활동사진").includes("활"), false, "한 글자는 가져가지 않는다 (활동사진 ≠ 활)");
eq(baseForms("기차").includes("차"), false, "한 글자는 가져가지 않는다 (기차 ≠ 차)");

console.log("\n한자 병기");
eq(baseForms("내불당(內佛堂)").includes("내불당"), true, "내불당(內佛堂) -> 내불당");
eq(baseForms("성삼문(成三問)").includes("성삼문"), true, "성삼문(成三問) -> 성삼문");
eq(baseForms("시표(時表)").includes("시표"), true, "시표(時表) -> 시표");

console.log("\n본문에서 자리 잡기");
const hit = (s, t) => occurrences(s, t).map((h) => s.slice(h.start, h.end));
eq(hit("고춧가루를 넣은 국", "고추"), ["고춧가루"], "조사는 밑줄에서 뺀다");
eq(hit("고춧가루 한 줌", "고추"), ["고춧가루"], "조사가 없어도 같다");
eq(hit("고춧잎은 쓴다", "고추"), ["고춧잎"], "다른 합성어도 잡는다");
eq(hit("고추와 고춧가루", "고추"), ["고추", "고춧가루"], "두 꼴을 각각 한 번씩");
eq(hit("고추를 심었다", "고추"), ["고추"], "본래 꼴은 그대로");
eq(hit("뒷문을 열었다", "뒤"), ["뒷문"], "뒤 + 문도 합성어다");
eq(hit("고춧을 넣었다", "고추"), [], "사이시옷 꼴 뒤에 조사만 있으면 합성어가 아니다");

console.log("\n한 글자 항목");
eq(baseForms("갓"), ["갓"], "한 글자도 자기 자신은 찾는다");
eq(baseForms("활"), ["활"], "활도 같다");

console.log("\n사전 판정까지");
const lex = await loadLexicon();
const era = { year: 1441, place: "경복궁", region: "조선" };
const j = (t) => judgeSpan(t, lex, era);
eq(j("고춧가루")?.verdict, "그때 없다", "고춧가루가 1441년에 걸린다");
eq(j("고춧가루")?.via, "고추", "어느 항목을 거쳤는지 남는다");
eq(j("고춧가루")?.entry?.available_from, 1600, "고추의 연대를 그대로 쓴다");
eq(j("고춧가루")?.origin, "lexicon", "모델이 아니라 사전이 답했다");
eq(j("소나무"), null, "사전에 없는 낱말은 그대로 없다");
eq(j("갓")?.verdict, "ok", "갓은 1441년에도 문제가 없다 (한 글자 항목)");
eq(j("활")?.verdict, "ok", "활도 같다");

console.log(`\n  ${pass}/${pass + fail} 통과\n`);
process.exit(fail ? 1 : 0);
