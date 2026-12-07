// 있었다가 없어졌다가 다시 생긴 것.
//
// 내불당은 세종 15년(1433)에 없어지고 세종 30년(1448)에 다시 세워졌다. 이광수가
// 『단종애사』에서 1441년 장면에 넣은 것은 그래서 오류다 — 그 앞에도 뒤에도
// 있었으니 available_from 하나로는 적을 수 없는 종류의 오류다.
//
// 공백 바깥에서는 그때 없다가 나오면 안 된다. 1420년 장면에 내불당을 쓴 작가는
// 틀리지 않았고, 우리는 최초 설치 연도를 모른다 — 그러면 모름이다.

import { loadLexicon, judgeThing, judgeSpan } from "../lib/lexicon.mjs";

let pass = 0;
let fail = 0;
const eq = (got, want, label) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "통과" : "실패"}  ${label}${ok ? "" : `\n          기대 ${JSON.stringify(want)} / 나옴 ${JSON.stringify(got)}`}`);
};

const lex = await loadLexicon();
const at = (year) => judgeSpan("내불당", lex, { year, place: "경복궁", region: "조선" });

console.log("\n내불당 — 1433년 철거, 1448년 중건, 1504년 철거");
eq(at(1441)?.verdict, "그때 없다", "1441년 (이광수의 오류)");
eq(at(1433)?.verdict, "그때 없다", "공백 첫 해");
eq(at(1448)?.verdict, "그때 없다", "중건을 명한 해 — 낙성은 12월이다");
eq(at(1420)?.verdict, "모름", "공백 앞 — 연대를 모르니 모름, 단정하지 않는다");
eq(at(1460)?.verdict, "모름", "중건 뒤 — 같다");
eq(at(1600)?.verdict, "그때 없다", "1504년 철거 뒤로는 다시 없다");
eq(at(1441)?.axis, "시간", "축은 시간이다");
eq(at(1441)?.origin, "lexicon", "모델이 아니라 사전이 답했다");
eq(/1433/.test(at(1441)?.근거 ?? ""), true, "근거에 실록 연도가 있다");

console.log("\n공백이 없는 항목은 그대로다");
const 고추 = (year) => judgeSpan("고추", lex, { year, place: "경복궁", region: "조선" });
eq(고추(1441)?.verdict, "그때 없다", "1441년 고추");
eq(고추(1700)?.verdict, "ok", "1700년 고추");

console.log("\n공백 자체의 셈");
const t = { term: "x", region: "조선", available_from: 1500, absent_between: [[1600, 1700]] };
eq(judgeThing(t, { year: 1450 }).verdict, "그때 없다", "연대 앞은 연대로 걸린다");
eq(judgeThing(t, { year: 1550 }).verdict, "ok", "연대 뒤 공백 앞");
eq(judgeThing(t, { year: 1650 }).verdict, "그때 없다", "공백 안");
eq(judgeThing(t, { year: 1750 }).verdict, "ok", "공백 뒤");
eq(judgeThing({ term: "y", region: "조선", available_from: 1500 }, { year: 1650 }).verdict, "ok",
  "absent_between 이 없으면 아무 일도 없다");

console.log(`\n  ${pass}/${pass + fail} 통과\n`);
process.exit(fail ? 1 : 0);
