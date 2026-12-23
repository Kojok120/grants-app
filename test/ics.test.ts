import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeText, foldLine, scheduleEvents, toIcs, whenNote, type IcsEvent } from "../src/shared/ics.ts";
import type { ScheduleRow } from "../src/shared/schedule.ts";

const NOW = new Date("2026-12-22T03:00:00Z");

test("TEXT のエスケープと、75 オクテットでの折り返し (字の途中で切らない)", () => {
	assert.equal(escapeText("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
	const line = `SUMMARY:${"締切".repeat(40)}`;
	const folded = foldLine(line);
	const enc = new TextEncoder();
	for (const l of folded.split("\r\n")) assert.ok(enc.encode(l).length <= 75, l);
	assert.equal(folded.replaceAll("\r\n ", ""), line);
	assert.equal(foldLine("SHORT"), "SHORT");
});

const ev = (e: Partial<IcsEvent>): IcsEvent => ({ uid: "a-e1-2027-01-18@grants-app", summary: "締切：制度A", description: "", url: null, cal: { date: "2027-01-18", time: null, tz: null, fuzzy: false }, ...e });

test(".ics: 日付だけの日程は終日 (終わりは翌日)、時刻のある日程は UTC の時刻 (終わりは書かない)。行は CRLF", () => {
	const s = toIcs([ev({}), ev({ uid: "b", cal: { date: "2027-02-15", time: "19:00", tz: "UTC", fuzzy: false }, url: "https://example.org/b", description: "注意\n2行目" })], NOW, "助成金のスケジュール");
	assert.ok(s.endsWith("END:VCALENDAR\r\n"));
	assert.ok(!/[^\r]\n/.test(s), "改行は CRLF だけ");
	const lines = s.split("\r\n");
	assert.equal(lines[0], "BEGIN:VCALENDAR");
	assert.ok(lines.includes("X-WR-CALNAME:助成金のスケジュール"));
	assert.ok(lines.includes("DTSTART;VALUE=DATE:20270118"));
	assert.ok(lines.includes("DTEND;VALUE=DATE:20270119"));
	assert.ok(lines.includes("DTSTART:20270215T190000Z"));
	assert.ok(lines.includes("DTSTAMP:20261222T030000Z"));
	assert.ok(lines.includes("DESCRIPTION:注意\\n2行目"));
	assert.ok(lines.includes("URL:https://example.org/b"));
	assert.equal(lines.filter((l) => l === "BEGIN:VEVENT").length, 2);
	assert.equal(lines.filter((l) => l.startsWith("DTEND")).length, 1);
	// 日本時間 (時間帯の書いていない時刻)
	assert.ok(toIcs([ev({ cal: { date: "2027-01-18", time: "23:59", tz: null, fuzzy: false } })], NOW, "x").includes("DTSTART:20270118T145900Z"));
});

const row = (r: Partial<ScheduleRow>): ScheduleRow => ({
	key: "a:e1",
	programId: "a",
	type: "締切",
	label: "締切",
	dateText: "1月18日",
	plain: false,
	weekday: "月",
	subs: ["23:59"],
	basis: "確定",
	pastText: null,
	sortDate: "2027-01-18",
	stripDate: "2027-01-18",
	cal: { date: "2027-01-18", time: "23:59", tz: null, fuzzy: false },
	notes: [],
	...r,
});

test("スケジュールの行から予定を作る: 件名に、目安の日付なら先頭に【目安】、日の決まらない日程は日付の書き方、確定でない日程は日付と根拠を言葉で添える。日の無い行は入れない", () => {
	const program = (id: string) => (id === "a" ? { name: "制度A", url: "https://example.org/a" } : undefined);
	const es = scheduleEvents(
		[
			row({ notes: [{ kind: "提出の形式", title: "電子申請のみ", note: "郵送は受け付けられません。", weight: 3, event: "e1", basis: "確定", round: null, source: "", kinds: [] }] }),
			row({ key: "a:e2", label: "結果通知", dateText: "3月下旬", weekday: null, subs: ["予定"], basis: "予定", cal: { date: "2027-03-25", time: null, tz: null, fuzzy: true } }),
			row({ key: "a:e3", label: "締切", dateText: "2月27日", weekday: null, subs: ["目安"], basis: "前回の例", pastText: "2月27日", cal: { date: "2027-02-27", time: null, tz: null, fuzzy: false } }),
			row({ key: "a:e5", label: "結果の通知", dateText: "3月下旬", weekday: null, subs: ["目安"], basis: "前回の例", pastText: "3月下旬", cal: { date: "2027-03-25", time: null, tz: null, fuzzy: true } }),
			row({ key: "a:e6", label: "助成金の入金", dateText: "4月20日", weekday: "火", subs: ["予定"], basis: "予定", cal: { date: "2027-04-20", time: null, tz: null, fuzzy: false } }),
			row({ key: "a:closes", label: "締切", dateText: "2月26日", weekday: null, subs: ["目安"], basis: "見込み", cal: { date: "2027-02-26", time: null, tz: null, fuzzy: false } }),
			row({ key: "a:e4", cal: null }),
			row({ key: "b:e1", programId: "b" }),
		],
		program,
	);
	assert.deepEqual(
		es.map((e) => e.summary),
		["締切：制度A", "結果通知：制度A（3月下旬の予定）", "【目安】締切：制度A（前回は2月27日）", "【目安】結果の通知：制度A（前回は3月下旬）", "助成金の入金：制度A（4月20日の予定）", "【目安】締切：制度A（2月26日ごろ）"],
	);
	assert.equal(es[0]?.description, "1月18日（月）　23:59\n・電子申請のみ：郵送は受け付けられません。");
	assert.equal(es[1]?.description, "3月下旬　予定", "前回の例でない添え書きはそのまま");
	assert.equal(es[5]?.description, "2月26日\nこの日付は、前回の募集の日付をもとにした目安です。今回の日付は公式ページで確認してください。\nhttps://example.org/a");
	assert.equal(es[0]?.uid, "a-e1-2027-01-18@grants-app");
	assert.equal(es[0]?.url, "https://example.org/a");
});

test("目安の日程の説明欄: 「目安」の語でなく、日付の次の行に意味と公式ページの URL を書く。時刻などほかの添え書きは日付の後ろに残す", () => {
	const PAST = "この日付は、前回の募集の日付をもとにした目安です。今回の日付は公式ページで確認してください。\nhttps://example.org/a";
	const past = { basis: "前回の例", weekday: null } as const;
	const es = scheduleEvents(
		[
			row({ ...past, subs: ["目安"], dateText: "2027年4月1日〜翌年3月31日", pastText: "2026年4月1日〜翌年3月31日", cal: { date: "2027-04-01", time: null, tz: null, fuzzy: true } }),
			row({
				...past,
				subs: ["17:00", "目安"],
				dateText: "2月27日",
				pastText: "2月27日",
				notes: [{ kind: "提出の形式", title: "電子申請のみ", note: "郵送は受け付けられません。", weight: 3, event: "e1", basis: "前回の例", round: null, source: "", kinds: [] }],
			}),
		],
		() => ({ name: "制度A", url: "https://example.org/a" }),
	);
	assert.equal(es[0]?.summary, "【目安】締切：制度A（前回は2026年4月1日〜翌年3月31日）");
	assert.equal(es[0]?.description, `2027年4月1日〜翌年3月31日\n${PAST}`);
	assert.equal(es[1]?.description, `2月27日　17:00\n${PAST}\n・電子申請のみ：郵送は受け付けられません。`);
});

test("件名に添える日付: 確定は日の決まらない日程だけ、例年は「例年は」、前回の例は前回の回の日付 (年をずらす前) で", () => {
	assert.equal(whenNote({ basis: "確定", dateText: "1月18日", pastText: null }, false), null);
	assert.equal(whenNote({ basis: "確定", dateText: "4月1日〜2028年3月31日", pastText: null }, true), "4月1日〜2028年3月31日");
	assert.equal(whenNote({ basis: "例年", dateText: "1月上旬", pastText: null }, true), "例年は1月上旬");
	assert.equal(whenNote({ basis: "前回の例", dateText: "11月1日〜2030年10月31日", pastText: "2026年11月1日〜2029年10月31日" }, true), "前回は2026年11月1日〜2029年10月31日");
});
