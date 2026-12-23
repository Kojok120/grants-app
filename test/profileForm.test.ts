import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReadHpFields } from "../src/shared/api.ts";
import { ANSWER_KEYS } from "../src/shared/answers.ts";
import { answerText, composeYearMonth, editedNote, FIELD_ORDER, legalFormOptions, monthOptions, originOf, parseCount, placeText, splitYearMonth, yearOptions } from "../src/client/profileForm.ts";

const TODAY = "2026-12-22";
const at = <T,>(value: T, inferred = false) => ({ value, quote: "引用", url: "https://a.example/", inferred });
const FIELDS: ReadHpFields = { orgName: null, legal_form: null, pref: at("岡山県"), city: at("倉敷市"), founded: at("2025-04"), active_since: null, employees: at(0), members: at(8, true), invested: null };

test("人数: 0 と未入力を分け、全角・桁区切り・「人」を読む。数でないもの・負の数・小数・大きすぎる数は読めない", () => {
	assert.deepEqual(parseCount("0"), { ok: true, value: 0 });
	assert.deepEqual(parseCount(" 　"), { ok: true, value: null });
	assert.deepEqual(parseCount("１２"), { ok: true, value: 12 });
	assert.deepEqual(parseCount("1,200人"), { ok: true, value: 1200 });
	assert.deepEqual(parseCount("8名"), { ok: true, value: 8 });
	assert.deepEqual(parseCount("1000000"), { ok: true, value: 1_000_000 });
	for (const s of ["-1", "1.5", "はち", "1〜3", "1000001", "99999999"]) assert.deepEqual(parseCount(s), { ok: false }, s);
});

test("年月: 両方がそろうまで未入力。今年は今月までしか選べず、未来になる組み合わせは未入力", () => {
	assert.equal(composeYearMonth("2025", "", TODAY), null);
	assert.equal(composeYearMonth("", "04", TODAY), null);
	assert.equal(composeYearMonth("2025", "04", TODAY), "2025-04");
	assert.equal(monthOptions("2026", TODAY).length, 12);
	assert.deepEqual(monthOptions("2027", "2027-02-01"), ["01", "02"]);
	assert.equal(composeYearMonth("2027", "03", "2027-02-01"), null);
	assert.equal(yearOptions(TODAY, "")[0], "2026");
	assert.equal(yearOptions(TODAY, "1887").at(-1), "1887");
	assert.deepEqual(splitYearMonth("2023-05"), { year: "2023", month: "05" });
	assert.deepEqual(splitYearMonth(null), { year: "", month: "" });
});

test("値の表示: 0人・なし・難しいは値、未入力は null", () => {
	assert.equal(answerText("employees", 0), "0人");
	assert.equal(answerText("invested", false), "なし");
	assert.equal(answerText("can_advance_money", false), "難しい");
	assert.equal(answerText("founded", "2025-04"), "2025年4月");
	assert.equal(answerText("members", null), null);
});

test("出どころ: 直したら出典の引用を出さず、元の値に戻せば出典も戻る。推測の印は確かめたら消える", () => {
	const p = (members: number | null, confirmed: "members"[] = []) => ({ answers: { members }, confirmed });
	assert.deepEqual(originOf("members", p(8), FIELDS), { state: "read", quote: "引用", unsure: true });
	assert.deepEqual(originOf("members", p(8, ["members"]), FIELDS), { state: "read", quote: "引用", unsure: false });
	assert.deepEqual(originOf("members", p(12), FIELDS), { state: "edited", read: "8人" });
	assert.deepEqual(originOf("members", p(null), FIELDS), { state: "edited", read: "8人" });
	assert.equal(originOf("invested", p(8), FIELDS), null);
	assert.equal(originOf("can_advance_money", p(8), FIELDS), null);
});

test("所在地: 都道府県を直したら、読み取った市区町村を付けない", () => {
	assert.equal(placeText({ answers: { pref: "岡山県" } }, FIELDS), "岡山県倉敷市");
	assert.equal(placeText({ answers: { pref: "広島県" } }, FIELDS), "広島県");
});

test("入力欄の並びにすべての項目がある。一覧に無い団体の種類も選択肢に残る", () => {
	assert.deepEqual([...FIELD_ORDER].sort(), [...ANSWER_KEYS].sort());
	assert.ok(legalFormOptions("農事組合法人").includes("農事組合法人"));
});

test("直した所の下の文: 直した項目の、読み取った名前と文だけを出す", () => {
	assert.equal(editedNote({ name: false, text: false }), null);
	assert.equal(editedNote({ text: "食事を出す" }), "修正済み（ホームページから読み取った文：食事を出す）");
	assert.equal(editedNote({ name: "食堂", text: "食事を出す" }), "修正済み\nホームページから読み取った名前：食堂\nホームページから読み取った内容：食事を出す");
	assert.equal(editedNote({ name: "食堂", text: false }), "修正済み（ホームページから読み取った名前：食堂）");
	assert.equal(editedNote({ text: "" }), "修正済み（ホームページから読み取った文：なし）");
});
