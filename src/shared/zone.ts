// 要項に書かれた時間帯の時刻を、UTC の時点や日本時間に直す純粋関数 (夏時間は Intl が決める)。
// .ics の時刻 (src/shared/ics.ts) と、スケジュールの表の「日本時間では翌日4:00」(src/shared/schedule.ts) が使う
import type { TimeZoneCode } from "./ahead.ts";

/** 要項に書かれた時間帯の IANA の名前。時間帯の書かれていない時刻は日本時間 */
export const IANA: Record<TimeZoneCode, string> = {
	JST: "Asia/Tokyo",
	UTC: "UTC",
	AoE: "Etc/GMT+12",
	ET: "America/New_York",
	PT: "America/Los_Angeles",
	CT: "America/Chicago",
	CET: "Europe/Paris",
	BST: "Europe/London",
	SGT: "Asia/Singapore",
	HKT: "Asia/Hong_Kong",
	AET: "Australia/Sydney",
};

/** その時間帯の、ある時点の UTC からのずれ (分)。夏時間も Intl が決める */
function offsetMinutes(zone: string, t: number): number {
	const f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
	const v: Record<string, number> = {};
	for (const p of f.formatToParts(new Date(t))) if (p.type !== "literal") v[p.type] = Number(p.value);
	const wall = Date.UTC(v.year ?? 1970, (v.month ?? 1) - 1, v.day ?? 1, v.hour ?? 0, v.minute ?? 0, v.second ?? 0);
	return Math.round((wall - t) / 60_000);
}

/** 時間帯 zone の壁の時計の日時 (date は YYYY-MM-DD、time は HH:MM) を、UTC の時点にする */
export function zonedToUtc(date: string, time: string, zone: string): Date {
	const [y, m, d] = date.split("-").map(Number);
	const [h, mi] = time.split(":").map(Number);
	const wall = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, h ?? 0, mi ?? 0);
	// ずれは時点で変わる (夏時間) ので、1 回直した時点のずれで直し直す
	const first = wall - offsetMinutes(zone, wall) * 60_000;
	return new Date(wall - offsetMinutes(zone, first) * 60_000);
}

const JST_OFFSET_MS = 9 * 3_600_000;

/** 要項の時間帯 tz の日時を、日本時間の暦の日 (YYYY-MM-DD) と時刻 (HH:MM) にする (日本時間に夏時間は無い) */
export function toJst(date: string, time: string, tz: TimeZoneCode): { date: string; time: string } {
	const iso = new Date(zonedToUtc(date, time, IANA[tz]).getTime() + JST_OFFSET_MS).toISOString();
	return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/**
 * 要項の時間帯 tz の日時を、日本時間で書く。日が同じなら「22:00」、変われば「翌日4:00」「前日23:00」。
 * 時は 0 を付けない (要項の時刻は表記のまま出すので、こちらだけの書き方)
 */
export function jstText(date: string, time: string, tz: TimeZoneCode): string {
	const j = toJst(date, time, tz);
	const diff = Math.round((Date.parse(`${j.date}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
	const day = diff === 0 ? "" : diff === 1 ? "翌日" : diff === -1 ? "前日" : `${Number(j.date.slice(5, 7))}月${Number(j.date.slice(8, 10))}日`;
	return `${day}${Number(j.time.slice(0, 2))}:${j.time.slice(3, 5)}`;
}
