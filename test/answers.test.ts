import { test } from "node:test";
import assert from "node:assert/strict";
import { askedKeys, isBlankAnswers, summarizeAnswers, yearMonth } from "../src/shared/answers.ts";
import type { Verdict } from "../src/shared/gate.ts";

test("今の条件の要約: 並びと言い方", () => {
	assert.deepEqual(summarizeAnswers({ legal_form: "合同会社", pref: "熊本県", founded: "2023-07", employees: 0, members: 2, invested: false, can_advance_money: false }), [
		"合同会社",
		"熊本県",
		"2023年7月設立",
		"2人で活動",
		"従業員0人",
		"出資なし",
		"費用の立て替えは難しい",
	]);
});

test("今の条件の要約: 未入力の項目は入れない。活動の開始、出資あり、立て替えできるも書ける", () => {
	assert.deepEqual(summarizeAnswers({}), []);
	assert.deepEqual(summarizeAnswers({ legal_form: " ", founded: "2025-04", active_since: "2023-05", invested: true, can_advance_money: true, members: null }), [
		"2025年4月設立",
		"2023年5月から活動",
		"出資あり",
		"費用の立て替えは可能",
	]);
});

test("年月の表示: 形が違えば出さない", () => {
	assert.equal(yearMonth("2023-07"), "2023年7月");
	assert.equal(yearMonth("昨年"), null);
	assert.deepEqual(summarizeAnswers({ founded: "昨年" }), []);
});

test("団体の情報が空: 空白だけ・null も空。0 人や「なし」は入力済み", () => {
	assert.ok(isBlankAnswers({}));
	assert.ok(isBlankAnswers({ legal_form: "  ", pref: null }));
	assert.ok(!isBlankAnswers({ employees: 0 }));
	assert.ok(!isBlankAnswers({ invested: false }));
});

test("要入力の項目: 未判定の理由になっている項目を、画面の順で重複なく", () => {
	const v = (keys: Verdict["ask"][number]["key"][]): Verdict => ({ out: [], advance: [], ask: keys.map((key) => ({ key, rule: "" })), ready: [] });
	assert.deepEqual(askedKeys([v(["members", "founded"]), v(["founded", "legal_form"]), v([])]), ["legal_form", "founded", "members"]);
	assert.deepEqual(askedKeys([]), []);
});
