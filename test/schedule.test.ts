import { test } from "node:test";
import assert from "node:assert/strict";
import type { Ahead, AheadEvent, AheadNote } from "../src/shared/ahead.ts";
import type { Program } from "../src/shared/programs.ts";
import {
	addYears,
	buildSchedule,
	dayOf,
	eventRow,
	formatWhen,
	matchDue,
	timeText,
	nextOccurrence,
	placeLabels,
	programRows,
	roundShifts,
	sortRows,
	stripOf,
	type ScheduleRow,
} from "../src/shared/schedule.ts";

const TODAY = "2026-12-22";

const prog = (id: string, p: Partial<Program> = {}): Program => ({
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
	closes: "2027-01-15",
	dateBasis: "確定",
	url: `https://example.org/${id}`,
	onlyFor: null,
	givesMoney: true,
	resultPages: [],
	terms: {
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
	},
	check: { state: "checked", unchecked: [], page: "今回の募集", on: "2026-12-16", sources: [] },
	...p,
});

/** 年まで分かる日程。approx・when・wd は ahead_check.py と同じ決め方で作る */
const ev = (id: string, e: Partial<AheadEvent> & { y?: number | null; m?: number | null } = {}): AheadEvent => {
	const y = e.y === undefined ? 2027 : e.y;
	const m = e.m === undefined ? 1 : e.m;
	const d = e.d === undefined ? 15 : e.d;
	const part = e.part ?? null;
	const approx = y !== null && m !== null ? dayOf(y, m, d, part) : null;
	return {
		id,
		type: "締切",
		label: e.type ?? "締切",
		basis: "確定",
		round: null,
		y,
		m,
		d,
		part,
		until: false,
		end: null,
		time: null,
		tz: null,
		approx,
		when: m === null ? (e.relative ?? "") : formatWhen(m, d, part),
		wd: approx !== null && d !== null ? (["日", "月", "火", "水", "木", "金", "土"][new Date(`${approx}T00:00:00Z`).getUTCDay()] as AheadEvent["wd"]) : null,
		relative: null,
		source: "https://example.org/doc",
		...e,
	};
};
const note = (title: string, n: Partial<AheadNote> = {}): AheadNote => ({ kind: "その他", title, note: `${title}の説明です。`, weight: 2, event: null, basis: "確定", round: null, source: "https://example.org/doc", kinds: [], ...n });
const ahead = (events: AheadEvent[], notes: AheadNote[] = []): Ahead => ({ state: "ok", reason: null, checkedOn: "2026-12-22", events, notes });
const brief = (rs: readonly ScheduleRow[]) => rs.map((r) => `${r.sortDate ?? "-"} ${r.dateText} ${r.label}`);

test("注意: ほかの種類の団体にだけ関わるものは出さない。種類が分からない団体には全部出す", () => {
	const ns = [note("全員"), note("任意団体", { kinds: ["voluntary"] }), note("法人", { kinds: ["npo", "nonprofit", "company"] })];
	const titles = (form: string | null) => programRows(prog("a", { closes: "2027-02-26" }), ahead([], ns), TODAY, form).flatMap((r) => r.notes.map((n) => n.title));
	assert.deepEqual(titles("特定非営利活動法人"), ["全員", "法人"]);
	assert.deepEqual(titles("任意団体"), ["全員", "任意団体"]);
	assert.deepEqual(titles("株式会社"), ["全員", "法人"]);
	assert.deepEqual(titles("社会福祉法人"), ["全員", "法人"]);
	assert.deepEqual(titles("個人事業主"), ["全員"]);
	for (const f of ["その他", "", null]) assert.deepEqual(titles(f), ["全員", "任意団体", "法人"]);
});

test("日付: 年をずらす (2 月 29 日は 28 日に)・日の無い日付の置き方・次に来る日", () => {
	assert.equal(addYears("2026-03-31", 1), "2027-03-31");
	assert.equal(addYears("2028-02-29", 1), "2029-02-28");
	assert.equal(dayOf(2027, 3, null, "下旬"), "2027-03-25");
	assert.equal(dayOf(2027, 2, null, "末"), "2027-02-28");
	assert.equal(dayOf(2027, 5, null, null), "2027-05-15");
	assert.equal(nextOccurrence(1, null, "上旬", TODAY), "2027-01-05");
	assert.equal(nextOccurrence(12, 25, null, TODAY), "2026-12-25");
	assert.equal(nextOccurrence(12, 1, null, TODAY), "2027-12-01");
	assert.equal(formatWhen(9, null, "末"), "9月末");
	assert.equal(formatWhen(8, null, "頃"), "8月ごろ");
	assert.equal(formatWhen(4, 30, null, 2028), "2028年4月30日");
});

test("前回の例は回ごとに同じ年数ずらす: 回の締切が今日以降になる年数 (締切の後の日程が未来でも一緒にずらす)", () => {
	// 令和9年度の回: 締切 2026-09-18 (過ぎた)、支援対象期間 2027-04-01 (未来だが前回の回の日程)
	const es = [
		ev("e1", { basis: "前回の例", round: "令和9年度", type: "受付開始", y: 2026, m: 8, d: 7 }),
		ev("e2", { basis: "前回の例", round: "令和9年度", y: 2026, m: 9, d: 18 }),
		ev("e3", { basis: "前回の例", round: "令和9年度", type: "事業期間", label: "支援対象期間", y: 2027, m: 4, d: 1, end: { y: 2028, m: 3, d: 31, part: null } }),
		// 締切の無い回は、いちばん後の日程でずらす
		ev("e4", { basis: "前回の例", round: "別の回", type: "結果", y: 2025, m: 12, d: 1 }),
		ev("e5", { basis: "前回の例", round: "別の回", type: "入金", y: 2026, m: 6, d: 1 }),
	];
	const k = roundShifts(es, TODAY);
	assert.equal(k.get("令和9年度"), 1);
	assert.equal(k.get("別の回"), 1);
	const rows = programRows(prog("a", { closes: "2027-09-18", dateBasis: "見込み" }), ahead(es), TODAY);
	assert.deepEqual(brief(sortRows(rows, ["a"])), [
		"2027-06-01 6月1日 入金",
		"2027-08-07 8月7日 受付開始",
		"2027-09-18 9月18日 締切",
		"2028-04-01 2028年4月1日〜翌年3月31日 支援対象期間",
	]);
	// 結果 2025-12-01 は 1 年ずらしても今日より前なので載せない
	const r = rows.find((x) => x.label === "締切");
	assert.equal(r?.weekday, null, "前回の例の曜日は前の年のものなので出さない");
	assert.deepEqual(r?.subs, ["目安"]);
	assert.equal(r?.stripDate, "2027-09-18");
});

test("年まで分かる日程: 今日より前に終わった日程は載せず、続いている期間は載せる。曜日・時刻・時間帯・根拠を添える", () => {
	const p = prog("a");
	assert.equal(eventRow(p, ev("e1", { type: "受付開始", y: 2026, m: 11, d: 13 }), 0, TODAY), null);
	const going = eventRow(p, ev("e2", { type: "面接", y: 2026, m: 12, d: null, end: { y: 2027, m: 2, d: null, part: null } }), 0, TODAY);
	assert.equal(going?.dateText, "2026年12月〜2月", "今日より前に始まった日は年を付ける");
	assert.equal(going?.cal, null, "今日より前に始まった日程はカレンダーに入れない");
	const due = eventRow(p, ev("e3", { y: 2027, m: 1, d: 18, time: "23:59" }), 0, TODAY);
	assert.equal(due?.dateText, "1月18日");
	assert.equal(due?.weekday, "月");
	assert.deepEqual(due?.subs, ["23:59"]);
	assert.deepEqual(due?.cal, { date: "2027-01-18", time: "23:59", tz: null, fuzzy: false });
	const utc = eventRow(p, ev("e4", { y: 2027, m: 2, d: 15, time: "19:00", tz: "UTC", basis: "予定" }), 0, TODAY);
	assert.deepEqual(utc?.subs, ["19:00（UTC。日本時間では翌日4:00）", "予定"], "時刻は要項の表記のまま、時間帯と日本時間を添える");
	const jst = eventRow(p, ev("e7", { y: 2027, m: 1, d: 20, time: "17:00", tz: "JST" }), 0, TODAY);
	assert.deepEqual(jst?.subs, ["17:00（日本時間）"]);
	const far = eventRow(p, ev("e5", { type: "報告", y: 2028, m: 4, d: null, part: "末" }), 0, TODAY);
	assert.equal(far?.dateText, "2028年4月末", "1 年以上先は年を付ける");
	assert.deepEqual(far?.cal, { date: "2028-04-30", time: null, tz: null, fuzzy: true });
	const span = eventRow(p, ev("e6", { type: "事業期間", y: 2027, m: 4, d: 1, end: { y: 2028, m: 3, d: 31, part: null } }), 0, TODAY);
	assert.equal(span?.dateText, "4月1日〜2028年3月31日");
	assert.equal(span?.weekday, null);
});

test("年が分からない日程は帯に置かず表だけ (並べる位置は次に来る同じ時期)。相対の日程は日付の無い行", () => {
	const p = prog("a", { closes: null, dateBasis: "未定" });
	const yl = eventRow(p, ev("e1", { y: null, m: 1, d: null, part: "上旬", basis: "例年" }), 0, TODAY);
	assert.equal(yl?.sortDate, "2027-01-05");
	assert.equal(yl?.stripDate, null);
	assert.equal(yl?.cal, null);
	assert.equal(yl?.dateText, "1月上旬");
	assert.deepEqual(yl?.subs, ["例年"]);
	const rel = eventRow(p, ev("e2", { y: null, m: null, d: null, type: "入金", relative: "請求書の提出から2週間程度", when: "請求書の提出から2週間程度" }), 0, TODAY);
	assert.equal(rel?.sortDate, null);
	assert.equal(rel?.plain, true);
	assert.equal(rel?.dateText, "請求書の提出から2週間程度");
});

test("受付中の制度の、年の分からない受付開始は載せない (今の回の受付開始は過ぎている)", () => {
	const es = [ev("e1", { type: "受付開始", y: null, m: 11, d: 10 }), ev("e2", { y: 2026, m: 12, d: 25 })];
	const open = programRows(prog("a", { closes: "2026-12-25" }), ahead(es), TODAY);
	assert.deepEqual(brief(open), ["2026-12-25 12月25日 締切"]);
	// 受付開始の前 (opens が先) なら載せる
	const before = programRows(prog("b", { closes: "2027-12-25", opens: "2027-11-10" }), ahead(es), TODAY);
	assert.equal(before.filter((r) => r.type === "受付開始").length, 1);
});

test("注意は関わる日程の行に付け、日程の無い注意・過ぎた日程の注意は最初の締切の行に付ける", () => {
	const es = [ev("e1", { type: "受付開始", y: 2026, m: 11, d: 1 }), ev("e2", { y: 2027, m: 1, d: 15 }), ev("e3", { type: "入金", y: 2027, m: 4, d: 20 })];
	const ns = [note("口座", { event: "e3", weight: 3 }), note("形式", { event: "e1" }), note("上限"), note("書類", { event: "e2", weight: 3 })];
	const rows = programRows(prog("a"), ahead(es, ns), TODAY);
	const notesOf = (label: string) => rows.find((r) => r.label === label)?.notes.map((n) => n.title);
	assert.deepEqual(notesOf("締切"), ["形式", "上限", "書類"]);
	assert.deepEqual(notesOf("入金"), ["口座"]);
});

test("日程に締切が無い制度: 締切の日が分かれば programs.json の締切 (見込みは「目安」)、通年・未定は「応募の受付」の行", () => {
	const est = programRows(prog("a", { closes: "2027-02-26", dateBasis: "見込み" }), ahead([ev("e1", { type: "結果", y: 2027, m: 3, d: 20 })], [note("上限")]), TODAY);
	const due = est.find((r) => r.type === "締切");
	assert.equal(due?.dateText, "2月26日");
	assert.equal(due?.weekday, null);
	assert.deepEqual(due?.subs, ["目安"]);
	assert.equal(due?.stripDate, "2027-02-26");
	assert.deepEqual(due?.notes.map((n) => n.title), ["上限"]);
	const fixed = programRows(prog("b", { closes: "2027-01-08" }), undefined, TODAY);
	assert.equal(fixed[0]?.weekday, "金");
	const always = programRows(prog("c", { closes: null, dateBasis: "通年" }), ahead([], [note("1団体1件", { weight: 3 })]), TODAY);
	assert.equal(always.length, 1);
	assert.equal(always[0]?.dateText, "通年");
	assert.equal(always[0]?.label, "応募の受付");
	assert.equal(always[0]?.sortDate, null);
	assert.equal(always[0]?.notes.length, 1);
});

test("締切が今日より前の制度は載せない (締切の当日は載せる)。表は日付の順、同じ日は時刻・おすすめの順、日付の無い行は後ろ", () => {
	const ps = new Map(
		[
			prog("past", { closes: "2026-12-21" }),
			prog("today", { closes: TODAY }),
			prog("later", { closes: "2027-01-15" }),
			prog("always", { closes: null, dateBasis: "通年" }),
			prog("same", { closes: "2027-01-15" }),
		].map((p) => [p.id, p]),
	);
	const ah: Record<string, Ahead> = {
		later: ahead([ev("e1", { time: "17:00" })]),
		same: ahead([ev("e1", { time: "12:00" })]),
		today: ahead([ev("e1", { y: 2026, m: 12, d: 22 })]),
	};
	const s = buildSchedule(["past", "always", "later", "today", "same", "missing", "later"], (id) => ps.get(id), (id) => ah[id], TODAY);
	assert.deepEqual(
		s.programs.map((p) => p.id),
		["always", "later", "today", "same"],
	);
	assert.deepEqual(s.closed, ["past"]);
	assert.deepEqual(
		s.rows.map((r) => r.programId),
		["today", "same", "later", "always"],
	);
});

test("月の帯: 今日の 1 週間前から、最後の点の 25 日後まで (3 か月より短くしない)。年の分からない日程は置かない。制度は最初の点の順", () => {
	const ps = new Map([prog("a", { closes: "2027-03-31" }), prog("b", { closes: "2027-01-18" })].map((p) => [p.id, p]));
	const ah: Record<string, Ahead> = {
		a: ahead([ev("e1", { y: 2027, m: 3, d: 31 }), ev("e2", { type: "入金", y: 2027, m: 8, d: null, part: "頃" }), ev("e3", { type: "結果", y: null, m: 6, d: null, part: "下旬" })]),
		b: ahead([ev("e1", { y: 2027, m: 1, d: 18 })]),
	};
	const s = buildSchedule(["a", "b"], (id) => ps.get(id), (id) => ah[id], TODAY);
	const st = stripOf(
		s.rows,
		s.programs.map((p) => p.id),
		TODAY,
	);
	assert.equal(st.from, "2026-12-15");
	assert.equal(st.to, "2027-09-09");
	assert.deepEqual(
		st.months.map((m) => m.text),
		["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月"],
	);
	assert.deepEqual(
		st.lanes.map((l) => l.programId),
		["b", "a"],
	);
	assert.deepEqual(
		st.lanes[1]?.points.map((p) => p.text),
		["締切", "入金"],
	);
	assert.ok(st.lanes[1]?.bar !== null);
	assert.equal(st.lanes[0]?.bar, null);
	assert.ok(Math.abs(st.today - 7 / 268) < 1e-9);
	// 点が近いときも 3 か月は取る
	const short = stripOf(s.rows.filter((r) => r.programId === "b"), ["b"], TODAY);
	assert.equal(short.to, "2027-03-15");
});

test("点の下の字: 締切を先に置き、重なる字は左右にずらし、それでも重なれば出さない", () => {
	const anchors = placeLabels(
		[
			{ x: 0.47, type: "表彰式", text: "表彰式" },
			{ x: 0.51, type: "締切", text: "締切" },
			{ x: 0.52, type: "その他", text: "アンケート回答" },
			{ x: 0.99, type: "結果", text: "結果" },
		],
		600,
	);
	assert.deepEqual(anchors, ["end", "center", null, "end"]);
});

test("時刻の添え書き: 日本時間でない時刻は、日付が分かれば日本時間を添える (括弧を入れ子にしない)。分からなければ時間帯の名前だけ", () => {
	assert.equal(timeText("12:00", "AoE", "2027-03-01"), "12:00（UTC-12。日本時間では翌日9:00）");
	assert.equal(timeText("12:00", "AoE", null), "12:00（UTC-12）");
	assert.equal(timeText("23:59", null, "2027-01-18"), "23:59");
	assert.equal(timeText("14:00", "CET", "2027-03-09"), "14:00（中央ヨーロッパ時間。日本時間では22:00）");
	// 夏時間: 米国東部は 2027-11-07 に夏時間が終わる
	assert.equal(timeText("12:00", "ET", "2027-11-06"), "12:00（米国東部時間。日本時間では翌日1:00）");
	assert.equal(timeText("12:00", "ET", "2027-11-08"), "12:00（米国東部時間。日本時間では翌日2:00）");
	const p = prog("a");
	// 年の分からない日程・期間は日付を決められないので、時間帯の名前だけ
	const yl = eventRow(p, ev("e1", { y: null, m: 3, d: 9, time: "14:00", tz: "CET" }), 0, TODAY);
	assert.deepEqual(yl?.subs, ["14:00（中央ヨーロッパ時間）"]);
	const span = eventRow(p, ev("e2", { type: "説明会", y: 2027, m: 3, d: 9, time: "14:00", tz: "CET", end: { y: 2027, m: 3, d: 10, part: null } }), 0, TODAY);
	assert.deepEqual(span?.subs, ["14:00（中央ヨーロッパ時間）"]);
	// 前回の例はずらした後の日付 (2027-07-01、米国東部は夏時間) で直す
	const past = eventRow(p, ev("e3", { basis: "前回の例", y: 2026, m: 7, d: 1, time: "12:00", tz: "ET" }), 1, TODAY);
	assert.deepEqual(past?.subs, ["12:00（米国東部時間。日本時間では翌日1:00）", "目安"]);
});

test("年をずらした期間の終わり: 翌年は「翌年」と書いて始まりに年を付け、2 年以上先は年を書く (始まりも 1 年以上先なら年を書く)。前回の回の日付は pastText", () => {
	const p = prog("a", { closes: "2027-09-17", dateBasis: "見込み" });
	const one = eventRow(p, ev("e1", { basis: "前回の例", type: "事業期間", y: 2026, m: 6, d: 1, end: { y: 2027, m: 5, d: 31, part: null } }), 1, TODAY);
	assert.equal(one?.dateText, "2027年6月1日〜翌年5月31日", "始まりはずらした後の年");
	assert.equal(one?.pastText, "2026年6月1日〜翌年5月31日", "前回の回の年");
	// 年をずらさない前回の例 (回の締切がまだ先) と、日の無い期間も同じ書き方
	const still = eventRow(p, ev("e6", { basis: "前回の例", type: "事業期間", y: 2027, m: 4, d: null, part: "上旬", end: { y: 2028, m: 3, d: null, part: "末" } }), 0, TODAY);
	assert.equal(still?.dateText, "2027年4月上旬〜翌年3月末");
	assert.equal(still?.pastText, "2027年4月上旬〜翌年3月末");
	// 同じ年の中で終わる期間と、例年の期間には年を付けない
	const same = eventRow(p, ev("e7", { basis: "前回の例", type: "事業期間", y: 2026, m: 6, d: 1, end: { y: 2026, m: 9, d: 30, part: null } }), 1, TODAY);
	assert.equal(same?.dateText, "6月1日〜9月30日");
	assert.equal(same?.pastText, "6月1日〜9月30日");
	const yearly = eventRow(p, ev("e8", { basis: "例年", type: "事業期間", y: 2026, m: 4, d: 1, end: { y: 2027, m: 3, d: 31, part: null } }), 1, TODAY);
	assert.equal(yearly?.dateText, "4月1日〜翌年3月31日");
	const three = eventRow(p, ev("e2", { basis: "前回の例", type: "事業期間", y: 2026, m: 11, d: 1, end: { y: 2029, m: 10, d: 31, part: null } }), 1, TODAY);
	assert.equal(three?.dateText, "11月1日〜2030年10月31日");
	assert.equal(three?.pastText, "2026年11月1日〜2029年10月31日");
	const monthOnly = eventRow(p, ev("e3", { basis: "前回の例", type: "事業期間", y: 2025, m: 8, d: null, end: { y: 2027, m: 3, d: null, part: null } }), 2, TODAY);
	assert.equal(monthOnly?.dateText, "8月〜2029年3月");
	// 始まりが 1 年以上先 (2028-04-01) なら始まりにも年
	const far = eventRow(p, ev("e4", { basis: "前回の例", type: "事業期間", y: 2027, m: 4, d: 1, end: { y: 2029, m: 3, d: 31, part: null } }), 1, TODAY);
	assert.equal(far?.dateText, "2028年4月1日〜2030年3月31日");
	// 前回の例でない日程は pastText なし
	assert.equal(eventRow(p, ev("e5", { y: 2027, m: 1, d: 20 }), 0, TODAY)?.pastText, null);
});

test("年をずらした先に無い日は書かない: 2月29日は、うるう年でなければ 28 日にする", () => {
	const p = prog("a");
	// 前回は 2027-03-01〜2028-02-29。1 年ずらすと終わりは 2029 年 (うるう年でない)
	const end = eventRow(p, ev("e1", { basis: "前回の例", type: "事業期間", y: 2027, m: 3, d: 1, end: { y: 2028, m: 2, d: 29, part: null } }), 1, TODAY);
	assert.equal(end?.dateText, "2028年3月1日〜翌年2月28日");
	assert.equal(end?.pastText, "2027年3月1日〜翌年2月29日", "前回の回の日付は変えない");
	const start = eventRow(p, ev("e2", { basis: "前回の例", y: 2024, m: 2, d: 29 }), 3, TODAY);
	assert.equal(start?.dateText, "2月28日");
	const leap = eventRow(p, ev("e3", { basis: "前回の例", y: 2024, m: 2, d: 29 }), 4, TODAY);
	assert.equal(leap?.dateText, "2月29日", "ずらした先もうるう年なら 29 日のまま");
});

test("締切の日は programs.json の締切にそろえる: 曜日をそろえて置き直した日付 (前回と 1〜2 日違う) でも、同じ回の締切は 1 つの日付", () => {
	const past = (e: Partial<AheadEvent>) => ev("e1", { basis: "前回の例", y: 2026, ...e });
	const p = prog("a", { closes: "2027-02-26", dateBasis: "見込み" });
	const rows = programRows(p, ahead([past({ m: 2, d: 27, time: "15:00" }), ev("e2", { basis: "前回の例", type: "結果", y: 2026, m: 5, d: 8 })]), TODAY);
	assert.deepEqual(brief(rows), ["2027-02-26 2月26日 締切", "2027-05-08 5月8日 結果"], "締切のほかの日程は同じ月日のまま");
	assert.deepEqual(rows[0]?.subs, ["15:00", "目安"]);
	assert.equal(rows[0]?.pastText, "2月27日", "前回の日付は変えない");
	assert.deepEqual(rows[0]?.cal, { date: "2027-02-26", time: "15:00", tz: null, fuzzy: false });
	// 月末の締切は、前日にずれない
	const end = programRows(prog("b", { closes: "2027-11-30", dateBasis: "見込み" }), ahead([past({ m: 11, d: 30 })]), TODAY);
	assert.deepEqual(brief(end), ["2027-11-30 11月30日 締切"]);
	// 2 年に 1 回の制度は、同じ回の日程も 2 年ずらす
	const biennial = programRows(prog("c", { closes: "2028-06-27", dateBasis: "見込み" }), ahead([past({ m: 6, d: 27 }), ev("e2", { basis: "前回の例", type: "発表", y: 2026, m: 11, d: 23 })]), TODAY);
	assert.deepEqual(biennial.map((r) => r.sortDate), ["2028-06-27", "2028-11-23"]);
	assert.equal(biennial[0]?.dateText, "2028年6月27日");
	// 年や日の分からない締切も、日付の分かる締切に
	const vague = programRows(prog("d", { closes: "2027-03-02" }), ahead([ev("e1", { y: null, m: 3, d: null })]), TODAY);
	assert.deepEqual([vague[0]?.dateText, vague[0]?.weekday, vague.length], ["3月2日", "火", 1]);
});

test("同じ回の締切が日程に無いとき (二次募集・別の助成の締切だけ) は、programs.json の締切の行を足す", () => {
	const second = ev("e1", { basis: "前回の例", round: "二次募集", y: 2026, m: 10, d: 23 });
	const p = prog("a", { closes: "2027-07-09", dateBasis: "見込み" });
	assert.equal(matchDue([second], p.closes), null);
	assert.deepEqual(brief(sortRows(programRows(p, ahead([second]), TODAY), ["a"])), ["2027-07-09 7月9日 締切", "2027-10-23 10月23日 二次募集の締切"]);
	// 前回の回の年度は外し、回の名前が無ければ締め切る月で言う
	const named = (n: Partial<AheadEvent>) => programRows(p, ahead([{ ...second, ...n }]), TODAY).find((r) => r.sortDate === "2027-10-23")?.label;
	assert.equal(named({ round: "令和8年度第2回", label: "申請の締切" }), "第2回の締切");
	assert.equal(named({ round: "令和8年度（2026年度）", label: "県への提出締切" }), "県への提出締切");
	assert.equal(named({ round: null, label: "第2期の締切" }), "第2期の締切");
	assert.equal(named({ round: null, label: "応募締切" }), "10月に締め切る回の締切");
	const relative = ev("e1", { y: null, m: null, d: null, label: "災害地助成の申請期間", relative: "決定後2か月間", when: "決定後2か月間" });
	assert.deepEqual(brief(sortRows(programRows(p, ahead([relative]), TODAY), ["a"])), ["2027-07-09 7月9日 締切", "- 決定後2か月間 災害地助成の申請期間"]);
});

test("受付開始の日も programs.json にそろえる: 前回と 1〜2 日違う日付は置き換え、同じ回の受付開始が日程に無ければ行を足す", () => {
	const past = (e: Partial<AheadEvent>) => ev("e1", { basis: "前回の例", type: "受付開始", y: 2026, ...e });
	const p = prog("a", { opens: "2027-05-12", opensBasis: "見込み", closes: "2027-06-22", dateBasis: "見込み" });
	const opens = (events: AheadEvent[], q = p) => programRows(q, ahead(events), TODAY).filter((r) => r.type === "受付開始").map((r) => [r.dateText, r.label, r.subs.join("・")]);
	assert.deepEqual(opens([past({ m: 5, d: 13 })]), [["5月12日", "受付開始", "目安"]]);
	assert.deepEqual(opens([]), [["5月12日", "受付開始", "目安"]]);
	assert.deepEqual(opens([past({ m: 9, d: 20 })]), [["9月20日", "ほかの回（9月）の受付開始", "目安"], ["5月12日", "受付開始", "目安"]]);
	assert.deepEqual(opens([past({ m: 9, d: 20, round: "令和8年度第2回" })]).map((x) => x[1]), ["第2回の受付開始", "受付開始"]);
	assert.deepEqual(opens([past({ m: 5, d: 13 }), past({ id: "e2", m: 8, d: 14, label: "申請受付開始" })]).map((x) => x[1]), ["受付開始", "申請受付開始"], "同じ回の受付開始があれば、ほかの手続きの名前は変えない");
	assert.deepEqual(opens([], prog("b", { opens: "2026-12-22", opensBasis: "確定", closes: "2027-01-31" })), [], "もう始まっているものは足さない");
});

test("日が公表されていない日付は時期で書く。並べる位置と .ics はその時期の目安の日で、過ぎたら .ics に入れない", () => {
	const p = prog("a", { opens: "2026-12-31", opensPart: "下旬", opensBasis: "予定", closes: "2027-01-31", closesPart: "下旬", dateBasis: "予定" });
	for (const events of [[], [ev("e1", { type: "受付開始", basis: "予定", y: 2026, m: 12, d: null, part: "下旬" }), ev("e2", { basis: "予定", m: 1, d: null, part: "下旬" })]]) {
		const rows = programRows(p, ahead(events), TODAY);
		assert.deepEqual(rows.map((r) => [r.type, r.dateText, r.weekday, r.subs.join("・"), r.sortDate]).sort(), [["受付開始", "12月下旬", null, "予定", "2026-12-25"], ["締切", "1月下旬", null, "予定", "2027-01-25"]]);
		assert.deepEqual(rows.find((r) => r.type === "締切")?.cal, { date: "2027-01-25", time: null, tz: null, fuzzy: true });
	}
	assert.equal(programRows(p, undefined, "2027-01-28").find((r) => r.type === "締切")?.cal, null);
});

test("今回の締切が公表されていれば、日程が前回の回のものでも「目安」と書かず、前回の時刻を今回の時刻として出さない", () => {
	const [r] = programRows(prog("a", { closes: "2027-03-03" }), ahead([ev("e1", { basis: "前回の例", y: 2026, m: 3, d: 9, time: "14:00", tz: "CET" })]), TODAY);
	assert.deepEqual([r?.dateText, r?.weekday, r?.subs, r?.cal?.time], ["3月3日", "水", [], null]);
});

test("同じ日の締切: 枠の名前が違えば別の行にし、同じ名前なら 1 行にする", () => {
	const p = prog("a", { closes: "2027-01-07" });
	const at = (id: string, label: string) => ev(id, { m: 1, d: 7, time: "17:00", label });
	const labels = (...events: AheadEvent[]) => programRows(p, ahead(events, [note("枠の注意", { event: "e2" })]), TODAY).map((r) => [r.label, r.notes.length]);
	assert.deepEqual(labels(at("e1", "8次締切"), at("e2", "複数者連携枠の締切")), [["8次締切", 0], ["複数者連携枠の締切", 1]]);
	assert.deepEqual(labels(at("e1", "締切"), at("e2", "締切")), [["締切", 1]], "消した行の注意は、残った締切の行に付く");
});

test("通年の制度: 回のある締切は回の名前を付け、「応募の受付 通年」の行も出す。過ぎた締切を来年の締切にしない", () => {
	const p = prog("a", { closes: null, dateBasis: "通年" });
	const rows = programRows(p, ahead([ev("e1", { round: "12月応募分", y: 2026, m: 12, d: 25 })]), TODAY);
	assert.deepEqual(brief(rows), ["2026-12-25 12月25日 12月応募分の締切", "- 通年 応募の受付"]);
	const closed = programRows(p, ahead([ev("e1", { basis: "前回の例", label: "直近のテーマの締切", y: 2026, m: 12, d: 11 })]), TODAY);
	assert.deepEqual(brief(closed), ["- 通年 応募の受付"]);
	const undecided = programRows(prog("b", { closes: null, dateBasis: "未定" }), ahead([ev("e1", { basis: "前回の例", y: 2026, m: 11, d: 12 })]), TODAY);
	assert.deepEqual(brief(undecided), ["2027-11-12 11月12日 締切"], "未定の制度は、前回の例を載せる");
});
