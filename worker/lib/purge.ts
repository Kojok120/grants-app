// 台帳 (Ledger) の IP の記録 (塩と回数) を、いつ・どこまで消すかの計算 (純粋関数)。日付の区切りは日本時間の 0 時
import { jstToday } from "../../src/shared/catalog.ts";

/** day (日本時間の日付 YYYY-MM-DD) の記録を消す時刻 (epoch ms)。次の日の日本時間 0 時 */
export const purgeAt = (day: string): number => Date.parse(`${day}T00:00:00+09:00`) + 24 * 3_600_000;

/** 残す最初の日。これより前の日の記録を消す。予定より遅れて動いても、動いた時刻の当日の分は残る */
export const keepFrom = (nowMs: number): string => jstToday(new Date(nowMs)).iso;

/** alarm に入れる時刻。days は記録が残っている日。残っていないか、同じかもっと早い予定 (current) がもうあれば null (入れ直さない) */
export function alarmToSet(current: number | null, days: readonly string[]): number | null {
	if (days.length === 0) return null;
	const at = Math.min(...days.map(purgeAt));
	return current !== null && current <= at ? null : at;
}
