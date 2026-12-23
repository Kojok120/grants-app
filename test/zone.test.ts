import { test } from "node:test";
import assert from "node:assert/strict";
import { jstText, toJst, zonedToUtc } from "../src/shared/zone.ts";

test("要項の時間帯の時刻を UTC にする (夏時間も)", () => {
	assert.equal(zonedToUtc("2027-01-18", "23:59", "Asia/Tokyo").toISOString(), "2027-01-18T14:59:00.000Z");
	assert.equal(zonedToUtc("2027-01-15", "12:00", "America/New_York").toISOString(), "2027-01-15T17:00:00.000Z");
	assert.equal(zonedToUtc("2027-07-15", "12:00", "America/New_York").toISOString(), "2027-07-15T16:00:00.000Z");
	assert.equal(zonedToUtc("2027-02-15", "19:00", "UTC").toISOString(), "2027-02-15T19:00:00.000Z");
	assert.equal(zonedToUtc("2027-03-09", "14:00", "Europe/Paris").toISOString(), "2027-03-09T13:00:00.000Z");
	assert.equal(zonedToUtc("2027-01-18", "23:59", "America/Los_Angeles").toISOString(), "2027-01-19T07:59:00.000Z");
});

test("要項の時間帯の時刻を日本時間にする (夏時間はその日付で決める)", () => {
	assert.deepEqual(toJst("2027-02-15", "19:00", "UTC"), { date: "2027-02-16", time: "04:00" });
	assert.deepEqual(toJst("2027-03-01", "12:00", "AoE"), { date: "2027-03-02", time: "09:00" });
	assert.deepEqual(toJst("2027-01-18", "23:59", "JST"), { date: "2027-01-18", time: "23:59" });
	// 米国太平洋: 冬 (UTC-8) と夏 (UTC-7)
	assert.deepEqual(toJst("2027-01-18", "23:59", "PT"), { date: "2027-01-19", time: "16:59" });
	assert.deepEqual(toJst("2027-07-15", "09:00", "PT"), { date: "2027-07-16", time: "01:00" });
	// 中央ヨーロッパ: 2027-03-28 に夏時間 (UTC+2) が始まる
	assert.deepEqual(toJst("2027-03-27", "14:00", "CET"), { date: "2027-03-27", time: "22:00" });
	assert.deepEqual(toJst("2027-03-29", "14:00", "CET"), { date: "2027-03-29", time: "21:00" });
	// 英国 (夏時間は UTC+1)
	assert.deepEqual(toJst("2027-06-01", "17:00", "BST"), { date: "2027-06-02", time: "01:00" });
});

test("日本時間の書き方: 日が同じなら時刻だけ、変われば翌日・前日。時に 0 を付けない", () => {
	assert.equal(jstText("2027-02-15", "19:00", "UTC"), "翌日4:00");
	assert.equal(jstText("2027-03-01", "12:00", "AoE"), "翌日9:00");
	assert.equal(jstText("2027-03-09", "14:00", "CET"), "22:00");
	assert.equal(jstText("2027-01-18", "23:59", "PT"), "翌日16:59");
	// オーストラリア東部 (1 月は夏時間 UTC+11) は日本より先
	assert.equal(jstText("2027-01-10", "01:00", "AET"), "前日23:00");
	assert.equal(jstText("2027-07-10", "01:00", "AET"), "0:00");
	assert.equal(jstText("2027-01-10", "09:30", "SGT"), "10:30");
});
