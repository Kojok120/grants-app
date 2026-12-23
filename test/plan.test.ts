import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { RankPick } from "../src/shared/api.ts";
import { jstToday, type Today } from "../src/shared/catalog.ts";
import { awardText, daysLeftText, isNow, noticeOf, peerRows, skipRows, splitPicks } from "../src/shared/plan.ts";
import { ProgramsFileSchema, type Program } from "../src/shared/programs.ts";
import { SampleSchema } from "../src/shared/sample.ts";
import { requestPlan, takePlanRequest } from "../src/client/planRequest.ts";
import { program } from "./fixtures.ts";

const day = (iso: string): Today => ({ iso, date: new Date(`${iso}T00:00:00Z`) });
const TODAY = day("2026-12-22");
const finder = (ps: readonly Program[]) => (id: string) => ps.find((p) => p.id === id);
const pick = (id: string): RankPick => ({ id, reasons: ["理由です"], lacking: [], cases: [] });
const read = (f: string): unknown => JSON.parse(readFileSync(new URL(`../src/data/${f}.json`, import.meta.url), "utf8"));

test("残りの日数: 当日は「今日が締切」、過ぎたもの・日付の無いものは出さない。年と月をまたいでも合う", () => {
	assert.equal(daysLeftText("2026-12-22", TODAY.iso), "今日が締切");
	assert.equal(daysLeftText("2026-12-23", TODAY.iso), "あと1日");
	assert.equal(daysLeftText("2027-01-15", TODAY.iso), "あと24日");
	assert.equal(daysLeftText("2026-12-21", TODAY.iso), null);
	assert.equal(daysLeftText(null, TODAY.iso), null);
	// 日本時間で日付が変わった直後 (UTC ではまだ前の日)
	assert.equal(daysLeftText("2026-12-23", jstToday(new Date("2026-12-22T15:00:00Z")).iso), "今日が締切");
});

test("節の分け方: 確定で過ぎていないものと通年は節 1 (応募をおすすめする制度)、見込み・未定・過ぎたものは節 2 (次回の募集に向けて準備する制度)", () => {
	const is = (dateBasis: Program["dateBasis"], closes: string | null) => isNow({ dateBasis, closes }, TODAY.iso);
	assert.equal(is("確定", "2027-01-15"), true);
	assert.equal(is("確定", "2026-12-22"), true);
	assert.equal(is("確定", "2026-12-21"), false);
	assert.equal(is("確定", null), false);
	assert.equal(is("通年", null), true);
	assert.equal(is("通年", "2026-12-21"), false);
	assert.equal(is("見込み", "2027-02-26"), false);
	assert.equal(is("見込み", null), false);
	assert.equal(is("未定", null), false);
});

test("節の分け方: 並びは rank の順のまま。データに無い制度は飛ばす。応募できるか決まらない項目を付ける", () => {
	const find = finder([
		program("late", { closes: "2027-03-01" }),
		program("soon", { closes: "2026-12-24", terms: { min_members: 3, needs_equity: true } }),
		program("guess", { closes: "2027-02-26", dateBasis: "見込み" }),
	]);
	const s = splitPicks(["late", "none", "guess", "soon"].map(pick), find, { members: 8 }, TODAY);
	assert.deepEqual(s.now.map((x) => x.program.id), ["late", "soon"]);
	assert.deepEqual(s.next.map((x) => x.program.id), ["guess"]);
	assert.equal(s.next[0]?.deadline.estimated, true);
	assert.deepEqual(s.now[1]?.ask, ["invested"]);
	assert.equal(s.now[1]?.canDraft, true);
	// 団体の情報を変えた後の古い結果に残った、今は応募できない制度
	assert.equal(splitPicks([pick("soon")], find, { members: 2 }, TODAY).now[0]?.canDraft, false);
});

test("見本の結果: 締切が過ぎると、制度が節 1 から節 2 へ「受付は終了」で移る", () => {
	const programs = ProgramsFileSchema.parse(read("programs")).programs;
	const picks = SampleSchema.parse(read("sample")).rank.picks.slice(0, 3);
	// 制度のデータは書き出し直しで変わるので、日付だけをここで決める
	const closes = ["2027-01-15", "2026-12-24", "2026-12-22"];
	const find = finder(picks.map((p, i) => ({ ...(programs.find((x) => x.id === p.id) ?? program(p.id)), closes: closes[i] ?? null, dateBasis: "確定" as const })));
	const on = (iso: string) => {
		const s = splitPicks(picks, find, {}, day(iso));
		return { now: s.now.length, closed: s.next.filter((x) => x.deadline.closed).length, notice: noticeOf(picks, s, false) };
	};
	assert.deepEqual(on("2026-12-22"), { now: 3, closed: 0, notice: null });
	assert.deepEqual(on("2026-12-23"), { now: 2, closed: 1, notice: null });
	assert.deepEqual(on("2027-01-15"), { now: 1, closed: 2, notice: null });
	assert.deepEqual(on("2027-01-16"), { now: 0, closed: 3, notice: "expired" });
});

test("知らせ: 古い・データに 1 つも無い。見込みだけの結果と、0 件の結果では選び直しを勧めない", () => {
	const guess = finder([program("a", { dateBasis: "見込み" })]);
	const notice = (ids: string[], stale: boolean) => {
		const picks = ids.map(pick);
		return noticeOf(picks, splitPicks(picks, guess, {}, TODAY), stale);
	};
	assert.equal(notice(["a"], false), null);
	assert.equal(notice(["a"], true), "stale");
	assert.equal(notice(["x", "y"], false), "gone");
	assert.equal(notice(["x"], true), "gone");
	assert.equal(notice([], false), null);
	assert.equal(notice([], true), "stale");
});

test("類似する団体: 応募可否は今の団体の情報で判定し、対象外には最初に合わない条件を付ける。データに無い制度だけの団体は出さない", () => {
	const find = finder([
		program("ok"),
		program("ask", { terms: { min_employees: 1 } }),
		program("pay", { terms: { pay: "postpaid" } }),
		program("out", { closes: "2026-12-01", terms: { company: "no", prefs: ["熊本県"] } }),
	]);
	const award = (programId: string, url: string | null = null) => ({ programId, year: 2024, result: "採択", amountYen: null, url });
	const peers = [
		{ org: "甲", orgType: null, what: "食堂", awards: [award("none", "https://example.org/x"), award("ok"), award("out", "https://example.org/o"), award("ask", "https://example.org/a"), award("pay")] },
		{ org: "乙", orgType: null, what: "塾", awards: [award("none")] },
	];
	const rows = peerRows(peers, [{ id: "ok", reason: "r" }], find, { legal_form: "株式会社", pref: "岡山県", can_advance_money: false }, TODAY);
	assert.deepEqual(rows.map((r) => [r.org, r.url]), [["甲", "https://example.org/o"]]);
	assert.deepEqual(rows[0]?.awards.map((x) => [x.program.id, x.status, x.closed]), [["ok", "match", false], ["out", "excluded", true], ["ask", "undecided", false], ["pay", "advance", false]]);
	assert.deepEqual(rows[0]?.awards.map((x) => x.skipped), [true, false, false, false], "見送りをすすめる制度には印を付ける");
	assert.match(rows[0]?.awards[1]?.reason ?? "", /^非営利団体・学校・研究者などが対象/);
	assert.equal(rows[0]?.awards[0]?.reason, null);
	assert.equal(rows[0]?.awards[3]?.reason, "立て替えが難しいと回答");
});

test("採択の文と、見送りの行", () => {
	assert.equal(awardText({ year: 2021, result: "採択", amountYen: 10_000_000 }), "2021年 採択 1,000万円");
	assert.equal(awardText({ year: 2021, result: "採択", amountYen: 19_947 }), "2021年 採択 19,947円");
	assert.equal(awardText({ year: 2023, result: "最終候補", amountYen: null }), "2023年 最終候補");
	assert.deepEqual(skipRows([{ id: "a", reason: "r" }, { id: "none", reason: "r" }], finder([program("a")])).map((x) => x.program.id), ["a"]);
});

test("選び始める意図は 1 回で使い切る", () => {
	assert.equal(takePlanRequest(), false);
	requestPlan();
	assert.equal(takePlanRequest(), true);
	assert.equal(takePlanRequest(), false);
});
