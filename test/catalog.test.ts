import { test } from "node:test";
import assert from "node:assert/strict";
import { aboutDay, countByStatus, deadlineNote, deadlineView, formatDay, groupByStatus, isClosed, jstToday, judgeAll, matchesQuery, narrowDown, neededCounts, opensText, sortByDeadline } from "../src/shared/catalog.ts";
import type { Terms } from "../src/shared/gate.ts";
import type { Program } from "../src/shared/programs.ts";

const T0: Terms = {
	company: "yes",
	npo: "yes",
	nonprofit: "yes",
	voluntary: "yes",
	individual: "yes",
	limits: {},
	prefs: [],
	base_ok_later: false,
	max_age_years: null,
	min_age_years: null,
	min_track_years: null,
	min_employees: null,
	min_members: null,
	needs_equity: false,
	needs_partner: false,
	english: false,
	pay: "unknown",
};
const prog = (id: string, p: Partial<Program> = {}, t: Partial<Terms> = {}): Program => ({
	id,
	name: `制度${id}`,
	org: "実施者",
	kind: "助成金",
	summary: "",
	amount: "",
	opens: null,
	opensPart: null,
	opensBasis: null,
	closesPart: null,
	closes: null,
	dateBasis: "確定",
	url: "https://example.org/",
	onlyFor: null,
	givesMoney: true,
	resultPages: [],
	terms: { ...T0, ...t },
	check: { state: "checked", unchecked: [], page: "今回の募集", on: "2026-12-16", sources: [] },
	...p,
});
const TODAY = jstToday(new Date("2026-12-22T03:00:00Z"));
const ids = (xs: { program: Program }[]) => xs.map((x) => x.program.id);

test("日本時間の今日: UTC で前日の 15 時以降は、日本ではもう翌日", () => {
	assert.equal(jstToday(new Date("2026-12-21T14:59:59Z")).iso, "2026-12-21");
	assert.equal(jstToday(new Date("2026-12-21T15:00:00Z")).iso, "2026-12-22");
	assert.deepEqual(jstToday(new Date("2026-12-21T15:00:00Z")).date, new Date(Date.UTC(2026, 11, 22)));
});

test("受付の終了: 締切の当日はまだ受付中、前日以前は終了、締切がなければ終了にしない", () => {
	assert.equal(isClosed("2026-12-22", "2026-12-22"), false);
	assert.equal(isClosed("2026-12-21", "2026-12-22"), true);
	assert.equal(isClosed(null, "2026-12-22"), false);
});

test("並べ替え: 締切の近い順 → 通年 → 未定 → 今回の受付が終わったもの", () => {
	const ps = [
		prog("closedLate", { closes: "2026-12-11" }),
		prog("undecidedDate", { closes: null, dateBasis: "未定" }),
		prog("far", { closes: "2027-09-30", dateBasis: "見込み" }),
		prog("yearRound", { closes: null, dateBasis: "通年" }),
		prog("closedEarly", { closes: "2026-11-30" }),
		prog("today", { closes: "2026-12-22" }),
		prog("soon", { closes: "2027-01-18" }),
	];
	assert.deepEqual(ids(sortByDeadline(judgeAll(ps, {}, TODAY))), ["today", "soon", "far", "yearRound", "undecidedDate", "closedEarly", "closedLate"]);
});

test("まとまり分け: 条件に合う・未判定・対象外に分け、それぞれ締切の順で、受付の終わったものは後ろ", () => {
	const ps = [
		prog("m-closed", { closes: "2026-12-01" }),
		prog("m-late", { closes: "2027-03-31" }),
		prog("m-soon", { closes: "2027-01-05" }),
		prog("u-1", { closes: "2027-02-01" }, { min_members: 5 }),
		prog("x-1", { closes: "2026-12-10" }, { prefs: ["東京都"] }),
		prog("x-2", { closes: "2027-01-10" }, { company: "no" }),
	];
	const g = groupByStatus(judgeAll(ps, { legal_form: "合同会社", pref: "熊本県" }, TODAY));
	assert.deepEqual(ids(g.match), ["m-soon", "m-late", "m-closed"]);
	assert.deepEqual(ids(g.undecided), ["u-1"]);
	assert.deepEqual(ids(g.excluded), ["x-2", "x-1"]);
	assert.equal(g.match[2]?.closed, true);
});

test("判定は締切の日で年数を数える", () => {
	const ps = [prog("a", { closes: "2027-03-31" }, { min_age_years: 2 }), prog("b", { closes: "2027-04-30" }, { min_age_years: 2 })];
	const js = judgeAll(ps, { founded: "2025-04" }, TODAY);
	assert.deepEqual(js.map((j) => j.status), ["excluded", "match"]);
});

test("検索: 制度名か実施者名の一部。全角・半角、大文字・小文字、空白を区別しない", () => {
	const p = { name: "SusHi Tech Challenge（ピッチコンテスト）", org: "東京都" };
	assert.ok(matchesQuery(p, ""));
	assert.ok(matchesQuery(p, "  "));
	assert.ok(matchesQuery(p, "sushi tech"));
	assert.ok(matchesQuery(p, "ＳＵＳＨＩ"));
	assert.ok(matchesQuery(p, "東京"));
	assert.ok(matchesQuery(p, "ピッチ"));
	assert.ok(!matchesQuery(p, "熊本"));
	assert.ok(!matchesQuery(p, "コンテスト東京"), "制度名と実施者名をまたいで一致させない");
});

test("日付の表示: 同じ年なら年を省く", () => {
	assert.equal(formatDay("2027-01-18"), "2027年1月18日");
	assert.equal(formatDay("2027-01-18", "2027-12-22"), "1月18日");
	assert.equal(formatDay("2027-01-18", "2026-12-22"), "2027年1月18日");
});

test("締切の表示: 見込み・受付の終了・通年・未定", () => {
	assert.deepEqual(deadlineView({ closes: "2027-03-31", dateBasis: "見込み" }, "2026-12-22", false), { text: "2027年3月31日", undated: false, estimated: true, planned: false, closed: false });
	assert.deepEqual(deadlineView({ closes: "2026-12-11", dateBasis: "確定" }, "2026-12-22", true), { text: "12月11日", undated: false, estimated: false, planned: false, closed: true });
	assert.deepEqual(deadlineView({ closes: null, dateBasis: "通年" }, "2026-12-22", true), { text: "通年", undated: true, estimated: false, planned: false, closed: false });
	assert.deepEqual(deadlineView({ closes: null, dateBasis: "見込み" }, "2026-12-22", true), { text: "未定", undated: true, estimated: false, planned: false, closed: false });
});

test("締切の日付: 目安には「ごろ」を付ける。受付が終わったもの・確定・通年には付けない", () => {
	const text = (closes: string | null, dateBasis: Program["dateBasis"]) => aboutDay(deadlineView({ closes, dateBasis }, "2026-12-22", false));
	assert.equal(text("2027-02-26", "見込み"), "2027年2月26日ごろ");
	assert.equal(text("2026-12-02", "見込み"), "2026年12月2日");
	assert.equal(text("2027-02-26", "確定"), "2027年2月26日");
	assert.equal(text(null, "見込み"), "未定");
	assert.equal(text(null, "通年"), "通年");
});

test("候補の絞り込みの内訳: 1 制度を 1 つの理由に数え (gate の条件の並びで最初に合わなかった条件)、合計は対象外の数と同じ。対象外、立て替えが必要、受付の終了の順に数える", () => {
	const ps = [
		prog("ok"),
		prog("ok-undecided", {}, { min_members: 3 }),
		prog("pref", {}, { prefs: ["東京都"] }),
		prog("pref-and-pay", {}, { prefs: ["大阪府"], pay: "postpaid" }),
		prog("pay", {}, { pay: "postpaid" }),
		prog("company-then-pref", {}, { company: "no", prefs: ["東京都"] }),
		prog("too-old", {}, { max_age_years: 1 }),
		prog("too-young", {}, { min_age_years: 5 }),
		prog("closed-and-pay", { closes: "2026-12-01" }, { pay: "postpaid" }),
		prog("closed", { closes: "2026-12-01" }),
		prog("closed-and-excluded", { closes: "2026-12-01" }, { prefs: ["東京都"] }),
		prog("employees", {}, { min_employees: 1 }),
	];
	const a = { legal_form: "株式会社", pref: "岡山県", founded: "2024-04", employees: 0, can_advance_money: false };
	const { candidates, filter } = narrowDown(judgeAll(ps, a, TODAY), a, TODAY);
	assert.deepEqual(ids(candidates), ["ok", "ok-undecided"]);
	assert.deepEqual(filter, {
		programs: 12,
		candidates: 2,
		undecided: 1,
		excluded: {
			count: 7,
			reasons: [
				{ key: "prefs", count: 3 },
				{ key: "company", count: 1 },
				{ key: "max_age_years", count: 1 },
				{ key: "min_age_years", count: 1 },
				{ key: "min_employees", count: 1 },
			],
		},
		advance: 2,
		closed: 1,
	});
	assert.equal(filter.excluded.reasons.reduce((n, r) => n + r.count, 0), filter.excluded.count);
	assert.equal(filter.candidates + filter.excluded.count + filter.advance + filter.closed, filter.programs);
});

test("項目ごとの判定に必要な制度の数: その項目が未入力なら未判定になる制度だけを数える。入力しても変わらず、ほかの答えで対象外の制度は数えない", () => {
	const ps = [
		prog("npoOnly", {}, { company: "no" }),
		prog("npoTokyo", {}, { company: "no", prefs: ["東京都"] }),
		prog("team", {}, { min_members: 2 }),
		prog("open"),
	];
	const blank = neededCounts(ps, {}, TODAY);
	assert.equal(blank.legal_form, 2);
	assert.equal(blank.pref, 1);
	assert.equal(blank.members, 1);
	assert.equal(blank.employees, 0);
	// 入力した後も同じ数
	assert.equal(neededCounts(ps, { members: 1 }, TODAY).members, 1);
	// 会社なら、東京都の制度は所在地を入力しても対象外のまま
	const company = neededCounts(ps, { legal_form: "株式会社" }, TODAY);
	assert.equal(company.pref, 0);
	assert.equal(company.legal_form, 2);
	assert.deepEqual(countByStatus(judgeAll(ps, { legal_form: "株式会社" }, TODAY)), { match: 1, undecided: 1, advance: 0, excluded: 2 });
});

test("日が公表されていない締切: 時期で書き、「ごろ」も「前回の締切日をもとにした目安」も付けない。時期の最後の日が過ぎるまでは終了にしない", () => {
	const p = { closes: "2027-01-31", closesPart: "下旬", dateBasis: "予定" } as const;
	const d = deadlineView(p, "2026-12-22", false);
	assert.equal(aboutDay(d), "2027年1月下旬");
	assert.equal(deadlineNote(d), "公式ページに予定として書かれている時期");
	assert.equal(deadlineNote(d, true), "予定");
	assert.equal(deadlineView(p, "2027-01-27", true).text, "1月下旬");
	assert.equal(deadlineView(p, "2027-01-31", true).closed, false);
	assert.equal(deadlineNote(deadlineView(p, "2027-02-01", true)), "今回の受付は終了");
});

test("受付開始の表示: 前回の日付をもとにしたものは「ごろ（目安）」、公式の予定は「（予定）」。始まったものは出さない", () => {
	const text = (opens: string | null, opensBasis: Program["opensBasis"], opensPart: Program["opensPart"] = null) => opensText({ opens, opensBasis, opensPart }, "2026-12-22", false);
	assert.equal(text("2027-01-04", "確定"), "2027年1月4日");
	assert.equal(text("2027-04-01", "見込み"), "2027年4月1日ごろ（目安）");
	assert.equal(text("2027-07-31", "予定", "頃"), "2027年7月ごろ（予定）");
	assert.equal(text("2026-12-31", "予定", "下旬"), "2026年12月下旬（予定）");
	assert.equal(text("2026-12-22", "確定"), null);
	assert.equal(text(null, null), null);
	assert.equal(opensText({ opens: "2026-12-26", opensBasis: "見込み", opensPart: null }, "2026-12-22", true), "12月26日ごろ（目安）");
});
