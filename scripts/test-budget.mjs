// The ceiling, tested without spending anything.
//
// The gate runs before a client is ever built, so a parse() that is over budget
// never touches the network. That is exactly what makes it testable for free —
// and worth testing, because the failure mode of a budget that silently does
// nothing is a bill.

import { mkdtempSync, writeFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const dir = mkdtempSync(join(tmpdir(), "timefit-budget-"));
process.env.TIMEFIT_LEDGER_DIR = dir;

const p = await import("../lib/provider.mjs");
const ledger = join(dir, "spend.json");

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = "") => {
  if (cond) { pass++; console.log(`  통과  ${name}`); }
  else { fail++; console.log(`  실패  ${name}  ${detail}`); }
};

const put = (total, unpriced = 0) =>
  writeFileSync(ledger, JSON.stringify({ total, calls: 1, unpriced, since: "2026-01-01" }));

// --- what the ceiling reads --------------------------------------------------

delete process.env.TIMEFIT_BUDGET_USD;
ok("기본값은 $5", p.budget() === 5, `받았다: ${p.budget()}`);

process.env.TIMEFIT_BUDGET_USD = "0.25";
ok("환경변수가 이긴다", p.budget() === 0.25, `받았다: ${p.budget()}`);

process.env.TIMEFIT_BUDGET_USD = "none";
ok("none 은 한도 없음", p.budget() === null);

process.env.TIMEFIT_BUDGET_USD = "낙서";
ok("못 읽을 값이면 $5 로 내려간다", p.budget() === 5, `받았다: ${p.budget()}`);

process.env.TIMEFIT_BUDGET_USD = "0";
ok("0 은 한도 없음이 아니라 아무것도 부르지 말라는 뜻", p.budget() === 0);

// --- the gate ----------------------------------------------------------------

const call = () =>
  p.parse({ system: "s", user: "u", schema: z.object({ a: z.string() }), effort: "low" });

process.env.TIMEFIT_BUDGET_USD = "5";
put(5.0001);
let threw = null;
try { await call(); } catch (e) { threw = e; }
ok("한도를 넘으면 부르지 않는다", threw?.code === "BUDGET", `받았다: ${threw?.name}`);
ok("얼마나 썼는지 말한다", threw?.spent === 5.0001 && threw?.budget === 5);

// Exactly at the line counts as reached — otherwise $5.00 of $5.00 keeps going.
put(5);
threw = null;
try { await call(); } catch (e) { threw = e; }
ok("딱 맞아도 멈춘다", threw?.code === "BUDGET");

// Under the line, the gate lets it through and the call fails for its own
// reason — no key, no network. Anything but BudgetError means the gate opened.
put(0.01);
threw = null;
try { await call(); } catch (e) { threw = e; }
ok("한도 아래면 통과시킨다", threw !== null && threw.code !== "BUDGET",
   `받았다: ${threw?.code ?? threw?.name}`);

process.env.TIMEFIT_BUDGET_USD = "none";
put(999);
threw = null;
try { await call(); } catch (e) { threw = e; }
ok("한도를 끄면 장부가 가득해도 통과", threw?.code !== "BUDGET");

// --- the ledger --------------------------------------------------------------

put(1.23, 2);
const s = p.spent();
ok("장부를 읽는다", s.total === 1.23 && s.unpriced === 2);

p.resetSpend();
ok("비우면 0 이 된다", p.spent().total === 0 && p.spent().calls === 0);
ok("비워도 파일은 남는다", existsSync(ledger));
const mode = (statSync(ledger).mode & 0o777).toString(8);
ok("비운 장부는 0600", mode === "600", `받았다: ${mode}`);

// --- 값을 모르는 호출 -----------------------------------------------------
//
// 공시 가격이 없는 모델은 costOf 가 null 을 내고, 전에는 그 null 이 장부에
// 0 으로 들어갔다. 즉 가격을 모르는 모델로는 한도 없이 쓸 수 있었다. 이제는
// 가장 비싼 값으로 어림해서 assumed 에 쌓고, 한도는 total + assumed 를 본다.

ok("출력 1000토큰은 가장 비싼 값으로 어림한다",
   p.assumedCostOf({ input: 0, cachedRead: 0, cacheWrite: 0, output: 1000 }) === 0.03,
   `받았다: ${p.assumedCostOf({ input: 0, cachedRead: 0, cacheWrite: 0, output: 1000 })}`);

ok("토큰 수조차 모르면 바닥값을 매긴다 — 공짜로 두지 않는다",
   p.assumedCostOf(undefined) === 0.01 && p.assumedCostOf({}) === 0.01);

ok("어림값은 실제 가격보다 높다", (() => {
  const u = { input: 2000, cachedRead: 0, cacheWrite: 0, output: 2000, model: "claude-haiku-5-5" };
  return p.assumedCostOf(u) > p.costOf(u, "claude-haiku-5-5");
})());

// assumed 칸이 없는 옛 장부는 0 으로 읽힌다. 그 호출들은 실제로 한도에
// 올라간 적이 없으니, 0 이 그 장부에 대한 사실이다.
put(1.0);
ok("옛 장부는 assumed 0 으로 읽는다", p.spent().assumed === 0);

const putA = (total, assumed) =>
  writeFileSync(ledger, JSON.stringify({ total, calls: 1, unpriced: 1, assumed, since: "2026-01-01" }));

process.env.TIMEFIT_BUDGET_USD = "5";
putA(1.0, 0.5);
ok("장부가 assumed 를 돌려준다", p.spent().assumed === 0.5);

// 핵심: 아는 돈만 보면 한참 아래인데, 어림한 돈을 더하면 한도를 넘는다.
putA(2.0, 3.5);
threw = null;
try { await call(); } catch (e) { threw = e; }
ok("아는 돈이 한도 아래라도 어림한 돈을 더해 멈춘다", threw?.code === "BUDGET",
   `받았다: ${threw?.code ?? threw?.name}`);
ok("멈출 때 쓴 숫자는 total + assumed", threw?.spent === 5.5);
ok("어림한 몫을 따로 말한다", threw?.assumed === 3.5);

// 어림한 돈을 빼면 통과해야 한다 — 같은 total 로.
putA(2.0, 0);
threw = null;
try { await call(); } catch (e) { threw = e; }
ok("어림한 돈이 없으면 같은 total 로 통과한다", threw !== null && threw.code !== "BUDGET",
   `받았다: ${threw?.code ?? threw?.name}`);

ok("비우면 assumed 도 0", (() => { p.resetSpend(); return p.spent().assumed === 0; })());

console.log(`\n  ${pass}/${pass + fail} 예산 통과 (키 없이, 비용 0)\n`);
process.exit(fail ? 1 : 0);
