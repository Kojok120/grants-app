import { test } from "node:test";
import assert from "node:assert/strict";
import { alarmToSet, keepFrom, purgeAt } from "../worker/lib/purge.ts";

const ms = (iso: string): number => Date.parse(iso);

test("消す時刻: その日の次の日の日本時間 0 時 (月末・年末・うるう日も)", () => {
	assert.equal(purgeAt("2026-12-22"), ms("2026-12-22T15:00:00Z"));
	assert.equal(purgeAt("2026-12-31"), ms("2026-12-31T15:00:00Z"));
	assert.equal(purgeAt("2028-02-28"), ms("2028-02-28T15:00:00Z"));
	assert.equal(purgeAt("2028-02-29"), ms("2028-02-29T15:00:00Z"));
});

test("残す最初の日: 日本時間の 0 時で切り替わる。遅れて動いても、動いた時刻の当日は残す", () => {
	assert.equal(keepFrom(ms("2026-12-22T14:59:59.999Z")), "2026-12-22");
	assert.equal(keepFrom(ms("2026-12-22T15:00:00.000Z")), "2026-12-23");
	// 予定の時刻に動けば、その日の記録は必ず消す側に入る
	assert.ok("2026-12-22" < keepFrom(purgeAt("2026-12-22")));
	// 12/22 の分の予定が 12/24 の昼まで遅れた: 12/23 までを消し、12/24 は残す
	const late = keepFrom(ms("2026-12-24T03:00:00Z"));
	assert.deepEqual(["2026-12-22", "2026-12-23", "2026-12-24"].filter((d) => d >= late), ["2026-12-24"]);
});

test("予定: 無ければ入れ、同じかもっと早い予定があれば入れ直さない。遅い予定は早める", () => {
	const at = purgeAt("2026-12-22");
	assert.equal(alarmToSet(null, ["2026-12-22"]), at);
	assert.equal(alarmToSet(at, ["2026-12-22"]), null);
	assert.equal(alarmToSet(at - 1000, ["2026-12-22"]), null);
	assert.equal(alarmToSet(purgeAt("2026-12-23"), ["2026-12-22"]), at);
});

test("動いた後の予定: 残っている日のうち一番早いもの。何も残っていなければ入れない", () => {
	assert.equal(alarmToSet(null, []), null);
	assert.equal(alarmToSet(null, ["2026-12-24", "2026-12-23"]), purgeAt("2026-12-23"));
});
