// スケジュールの「カレンダーに追加」で書き出す .ics (RFC 5545) を作る純粋関数。
// 日付だけの日程は終日、時刻のある日程は時刻つき (要項の時間帯から UTC に直して書く)。
// 年まで分かり今日以降の日程だけを入れる (年の分からない日程・相対の日程は日を決められないので入れない)
import { BASIS_SUB, type CalTime, type ScheduleRow } from "./schedule.ts";
import { IANA, zonedToUtc } from "./zone.ts";

const compactDate = (iso: string): string => iso.replaceAll("-", "");
const compactUtc = (t: Date): string => t.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const nextDay = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** TEXT の値のエスケープ (\ ; , と改行) */
export const escapeText = (s: string): string => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** 1 行を 75 オクテットごとに折り返す (続きの行は空白で始める。UTF-8 の字の途中では切らない) */
export function foldLine(line: string): string {
	const enc = new TextEncoder();
	const out: string[] = [];
	let cur = "";
	let size = 0;
	for (const ch of line) {
		const n = enc.encode(ch).length;
		const max = out.length === 0 ? 75 : 74;
		if (size + n > max) {
			out.push(cur);
			cur = "";
			size = 0;
		}
		cur += ch;
		size += n;
	}
	out.push(cur);
	return out.join("\r\n ");
}

export interface IcsEvent {
	uid: string;
	summary: string;
	description: string;
	url: string | null;
	cal: CalTime;
}

/** 日時の行。時刻があれば UTC の時点 (終わりは書かない = 長さ 0)、無ければ終日 (終わりは翌日) */
function timeLines(c: CalTime): string[] {
	if (c.time === null) return [`DTSTART;VALUE=DATE:${compactDate(c.date)}`, `DTEND;VALUE=DATE:${compactDate(nextDay(c.date))}`];
	return [`DTSTART:${compactUtc(zonedToUtc(c.date, c.time, IANA[c.tz ?? "JST"]))}`];
}

export function toIcs(events: readonly IcsEvent[], now: Date, calName: string): string {
	const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//grants-app//schedule//JA", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${escapeText(calName)}`];
	for (const e of events) {
		lines.push(
			"BEGIN:VEVENT",
			`UID:${e.uid}`,
			`DTSTAMP:${compactUtc(now)}`,
			...timeLines(e.cal),
			`SUMMARY:${escapeText(e.summary)}`,
			...(e.description === "" ? [] : [`DESCRIPTION:${escapeText(e.description)}`]),
			...(e.url === null ? [] : [`URL:${e.url}`]),
			"END:VEVENT",
		);
	}
	lines.push("END:VCALENDAR");
	return lines.map(foldLine).join("\r\n") + "\r\n";
}

/**
 * 件名に添える日付の書き方。カレンダーで件名だけを見て、日付がどれだけ確かか分かるようにする。
 * 確定は日が決まっていない日程 (上旬・月だけ・期間) だけ日付を書き (例 3月下旬)、
 * 確定でない日程は「4月20日の予定」「例年は3月下旬」「前回は3月下旬」「2月26日ごろ」と書く
 */
export function whenNote(r: Pick<ScheduleRow, "basis" | "dateText" | "pastText">, fuzzy: boolean): string | null {
	switch (r.basis) {
		case "確定":
			return fuzzy ? r.dateText : null;
		case "予定":
			return `${r.dateText}の予定`;
		case "例年":
			return `例年は${r.dateText}`;
		case "前回の例":
			return `前回は${r.pastText ?? r.dateText}`;
		case "見込み":
			return `${r.dateText}ごろ`;
	}
}

const PAST_NOTE = "この日付は、前回の募集の日付をもとにした目安です。今回の日付は公式ページで確認してください。";
/** 目安の日付の日程の説明欄に書く文。カレンダーには画面の凡例が無いので、添え書きの意味を書く。確定と予定は公表された日付なので書かない */
const ROUGH_NOTE: Partial<Record<ScheduleRow["basis"], string>> = {
	前回の例: PAST_NOTE,
	見込み: PAST_NOTE,
	例年: "この日付は、例年の時期をもとにした目安です。今回の日付は公式ページで確認してください。",
};

/**
 * スケジュールの行を .ics の予定にする。件名は「予定の名前：制度名（日付の書き方）」。
 * 目安の日付は、件名の先頭に【目安】を付け (件名の後ろは切れやすい)、説明欄に公式ページの URL も書く (URL の欄を出さないカレンダーがある)
 */
export function scheduleEvents(rows: readonly ScheduleRow[], program: (id: string) => { name: string; url: string } | undefined): IcsEvent[] {
	return rows.flatMap((r) => {
		const p = program(r.programId);
		if (r.cal === null || p === undefined) return [];
		const note = whenNote(r, r.cal.fuzzy);
		const rough = ROUGH_NOTE[r.basis];
		const subs = rough === undefined ? r.subs : r.subs.filter((s) => s !== BASIS_SUB[r.basis]);
		const when = [r.dateText + (r.weekday === null ? "" : `（${r.weekday}）`), ...subs].join("　");
		const notes = r.notes.map((n) => `・${n.title}：${n.note}`);
		return [
			{
				uid: `${r.key.replace(/[^\w.-]/g, "-")}-${r.cal.date}@grants-app`,
				summary: `${rough === undefined ? "" : "【目安】"}${r.label}：${p.name}${note === null ? "" : `（${note}）`}`,
				description: [when, ...(rough === undefined ? [] : [rough, p.url]), ...notes].join("\n"),
				url: p.url,
				cal: r.cal,
			},
		];
	});
}
