// 書き出した src/data/ahead.json の検査: 形 (根拠の文の欄が無い)・programs.json との対応・見本の団体のスケジュール
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AheadFileSchema } from "../src/shared/ahead.ts";
import { ProgramsFileSchema } from "../src/shared/programs.ts";
import { SampleSchema } from "../src/shared/sample.ts";
import { deadlineView, opensText } from "../src/shared/catalog.ts";
import { scheduleEvents, toIcs } from "../src/shared/ics.ts";
import { buildSchedule, dayOf, formatWhen, matchDue, matchOpen, type ScheduleRow } from "../src/shared/schedule.ts";
import { toJst } from "../src/shared/zone.ts";

const readJson = (rel: string): unknown => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const raw = readJson("../src/data/ahead.json");
const AHEAD = AheadFileSchema.parse(raw);
const programsRaw = readJson("../src/data/programs.json");
const PROGRAMS = ProgramsFileSchema.parse(programsRaw).programs;
const SAMPLE = SampleSchema.parse(readJson("../src/data/sample.json"));
const byId = new Map(PROGRAMS.map((p) => [p.id, p]));

test("ahead.json: 決めた項目だけ (要項の根拠の文の欄が無い)、制度は programs.json にあるもの、注意の日程は同じ制度の日程", () => {
	const text = JSON.stringify(raw);
	for (const k of ["quote", "year_quote", "date_text", "label_quote", "copied", "dropped"]) assert.ok(!text.includes(`"${k}"`), k);
	for (const [id, a] of Object.entries(AHEAD.programs)) {
		assert.ok(byId.has(id), id);
		const ids = new Set(a.events.map((e) => e.id));
		for (const n of a.notes) assert.ok(n.event === null || ids.has(n.event), `${id} ${n.event}`);
	}
	// programs.json (全部の画面が最初に読む) には入れない
	assert.ok(!JSON.stringify(programsRaw).includes('"ahead"'));
});

test("ahead.json: 日付の欄 (when) は月・日・時期から作った書き方と同じ (画面は年を足して同じ書き方で出す)", () => {
	for (const [id, a] of Object.entries(AHEAD.programs)) {
		for (const e of a.events) {
			if (e.m === null) {
				assert.equal(e.when, e.relative, `${id} ${e.id}`);
				continue;
			}
			assert.equal(e.when?.replaceAll("頃", "ごろ"), (e.until ? "〜" : "") + formatWhen(e.m, e.d, e.part), `${id} ${e.id}`);
		}
	}
});

test("見本の団体のスケジュール: 締切の過ぎた制度 (12/22〜25 締切) は、その翌日から載らない", () => {
	const picks = SAMPLE.rank.picks.map((p) => p.id);
	const at = (today: string) => buildSchedule(picks, (id) => byId.get(id), (id) => AHEAD.programs[id], today);
	const before = at("2026-12-22");
	const after = at("2026-12-26");
	const closing = picks.filter((id) => {
		const c = byId.get(id)?.closes;
		return c !== null && c !== undefined && c >= "2026-12-22" && c <= "2026-12-25";
	});
	assert.ok(closing.length > 0, "見本のおすすめに 12/22〜25 締切の制度がある");
	for (const id of closing) {
		assert.ok(before.programs.some((p) => p.id === id), `${id} は 12/22 には載る`);
		assert.ok(after.closed.includes(id), `${id} は 12/26 には載らない`);
		assert.ok(!after.rows.some((r) => r.programId === id));
	}
	// 載せた制度の締切の行は、どれも今日以降
	for (const r of after.rows) if (r.type === "締切" && r.sortDate !== null && r.stripDate !== null) assert.ok(r.sortDate >= "2026-12-26", r.key);
});

const TODAY = "2026-12-22";
const find = (id: string) => byId.get(id);
/** 締切の行の、日本時間の暦の日。確定の締切は programs.json が日本時間の日なので、海外の時刻の日程 (日付の欄はその国の日、添え書きに日本時間) は日本時間に直して比べる */
const jstDay = (r: ScheduleRow): string | null => (r.cal?.time != null && r.cal.tz !== null ? toJst(r.cal.date, r.cal.time, r.cal.tz).date : r.sortDate);

test("全件: 締切の分かる制度は、おすすめ・制度を探す・詳細 (programs.json) とスケジュール・.ics の締切が 1 つの日付", () => {
	const open = PROGRAMS.filter((p) => p.closes !== null && p.closes >= TODAY);
	assert.ok(open.length > 100);
	for (const p of open) {
		const { rows } = buildSchedule([p.id], find, (id) => AHEAD.programs[id], TODAY);
		// 日が公表されていない締切は、その時期の目安の日に置く
		const at = p.closesPart === null ? p.closes : dayOf(Number(p.closes?.slice(0, 4)), Number(p.closes?.slice(5, 7)), null, p.closesPart);
		const same = rows.filter((r) => r.type === "締切" && (r.sortDate === at || jstDay(r) === at));
		// 同じ日に 2 行あってよいのは、枠の名前が違うときだけ
		assert.equal(new Set(same.map((r) => r.label)).size, same.length, `${p.id}: ${same.map((r) => r.label).join("、")}`);
		assert.ok(same.length === 1 || (p.id === "digital-ai-donyu" && same.length === 2), `${p.id} ${p.closes}: ${rows.filter((r) => r.type === "締切").map((r) => r.dateText).join("、")}`);
		const [r] = same;
		assert.ok(r);
		// 日付の欄の文字も、一覧・詳細と同じ (海外の時刻は、日本時間を添える)
		const text = deadlineView(p, TODAY, true).text.replace(/^\d+年/, "");
		if (r.sortDate === at) assert.equal(r.dateText.replace(/^\d+年/, ""), text, p.id);
		else assert.ok(r.subs.some((s) => s.includes("日本時間では")), p.id);
		// ほかの締切の行は、1 週間以上離れた別の回・別の段階の締切だけ (同じ回の締切が 1〜2 日違いで並ばない)
		if (p.dateBasis === "見込み") for (const o of rows) if (o !== r && o.type === "締切" && o.basis === "前回の例" && o.sortDate !== null) assert.ok(Math.abs(Date.parse(o.sortDate) - Date.parse(p.closes ?? "")) >= 7 * 86_400_000, `${p.id} ${o.sortDate}`);
		// .ics
		const events = scheduleEvents([r], find);
		assert.equal(events.length, 1, p.id);
		assert.ok(toIcs(events, new Date("2026-12-22T00:00:00Z"), "x").includes(r.cal?.time ? "DTSTART:" : `DTSTART;VALUE=DATE:${at?.replaceAll("-", "")}`), p.id);
	}
});

test("全件: これからの受付開始は、制度の詳細 (programs.json) とスケジュールで 1 つの日付", () => {
	const soon = PROGRAMS.filter((p) => opensText(p, TODAY, true) !== null && (p.closes === null || p.closes >= TODAY));
	assert.ok(soon.length > 80);
	for (const p of soon) {
		const { rows } = buildSchedule([p.id], find, (id) => AHEAD.programs[id], TODAY);
		const day = opensText(p, TODAY, true)?.replace(/ごろ（目安）$|（予定）$/, "").replace(/^\d+年/, "");
		const same = rows.filter((r) => r.type === "受付開始" && r.dateText.replace(/^\d+年/, "") === day);
		assert.equal(same.length, 1, `${p.id} ${day}: ${rows.filter((r) => r.type === "受付開始").map((r) => `${r.dateText} ${r.label}`).join("、")}`);
		assert.equal(same[0]?.subs.includes("予定"), p.opensBasis === "予定", p.id);
		assert.equal(same[0]?.basis === "確定", p.opensBasis === "確定", p.id);
		// ほかの受付開始の行は、別の回か別の手続き (名前で見分けられる)
		for (const r of rows) if (r !== same[0] && r.type === "受付開始") assert.notEqual(r.label, same[0]?.label, p.id);
	}
});

test("全件: 前回から推定した日付 (見込み) の制度に、同じ回の公表された日付が無い (公表されていれば programs.json を確定か予定にする)", () => {
	const announced = (e: { basis: string } | undefined) => e?.basis === "確定" || e?.basis === "予定";
	for (const p of PROGRAMS) {
		const events = AHEAD.programs[p.id]?.events ?? [];
		if (p.dateBasis === "見込み") assert.ok(!announced(matchDue(events, p.closes)?.event), `${p.id} 締切`);
		if (p.opensBasis === "見込み") assert.ok(!announced(matchOpen(events, p.opens)?.event), `${p.id} 受付開始`);
	}
});

test("全件: 日が公表されていない日付は、その時期の最後の日で持つ", () => {
	const last = { 上旬: 10, 中旬: 20 } as const;
	for (const p of PROGRAMS) {
		for (const [iso, part] of [[p.opens, p.opensPart], [p.closes, p.closesPart]] as const) {
			if (part === null) continue;
			assert.ok(iso !== null, p.id);
			const [y = 0, m = 0, d] = iso.split("-").map(Number);
			assert.equal(d, part === "上旬" || part === "中旬" ? last[part] : new Date(Date.UTC(y, m, 0)).getUTCDate(), p.id);
		}
	}
});

test("全件: 見込みの締切は、前回が月末なら次も月末 (曜日をそろえて前日にしない)", () => {
	const day = 86_400_000;
	const isMonthEnd = (iso: string) => new Date(Date.parse(iso) + day).getUTCDate() === 1;
	for (const p of PROGRAMS) {
		if (p.closes === null || p.dateBasis !== "見込み") continue;
		for (const e of AHEAD.programs[p.id]?.events ?? []) {
			if (e.type !== "締切" || e.basis !== "前回の例" || e.approx === null || e.d === null) continue;
			const n = Math.round((Date.parse(p.closes) - Date.parse(e.approx)) / day);
			if (isMonthEnd(e.approx) && n > 350 && n < 380) assert.ok(isMonthEnd(p.closes), `${p.id} ${e.approx} → ${p.closes}`);
		}
	}
});

test("全件: 通年の制度に、回の名前の無い日付だけの締切は出ず、「応募の受付 通年」の行がある", () => {
	for (const p of PROGRAMS.filter((x) => x.dateBasis === "通年")) {
		const { rows } = buildSchedule([p.id], find, (id) => AHEAD.programs[id], TODAY);
		assert.equal(rows.filter((r) => r.label === "応募の受付" && r.dateText === "通年").length, 1, p.id);
		for (const r of rows) if (r.type === "締切" && r.sortDate !== null) assert.notEqual(r.label, "締切", p.id);
	}
});
