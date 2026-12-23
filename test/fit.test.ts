import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isClosed, jstToday } from "../src/shared/catalog.ts";
import { advanceText, closedText, draftOffer, excludedText } from "../src/shared/fit.ts";
import { gate, type AnswerKey, type Verdict } from "../src/shared/gate.ts";
import { ProgramsFileSchema } from "../src/shared/programs.ts";
import { SampleSchema } from "../src/shared/sample.ts";

const miss = (key: AnswerKey) => ({ key, rule: "条件", have: "回答" });
const out = (...keys: AnswerKey[]): Verdict => ({ out: keys.map(miss), advance: [], ask: [], ready: [] });
const FITS = out();
const ADVANCE: Verdict = { ...FITS, advance: [miss("can_advance_money")] };
const read = (f: string): unknown => JSON.parse(readFileSync(new URL(`../src/data/${f}.json`, import.meta.url), "utf8"));

test("対象外の文: 合わない条件の名前を書く。2 つは「と」、3 つからは「、」でつなぎ、同じ項目は 1 回", () => {
	assert.equal(excludedText(out("pref")), "あなたの団体は、所在地の条件に合わないため対象外です。");
	assert.equal(excludedText(out("pref", "employees")), "あなたの団体は、所在地と従業員数の条件に合わないため対象外です。");
	assert.equal(excludedText(out("legal_form", "founded", "founded", "active_since")), "あなたの団体は、団体の種類、設立からの年数、活動実績の年数の条件に合わないため対象外です。");
});

test("応募できない制度: 新しい下書きは作れない。理由と直す項目を、合わない条件に合わせて書く", () => {
	assert.deepEqual(draftOffer(out("pref"), false, false), {
		create: false,
		label: null,
		note: "所在地の条件に合わないため、下書きは作れません。登録した所在地に誤りがあるときは、団体の情報を修正してください。",
	});
	assert.equal(draftOffer(out("pref", "founded"), false, false).note, "所在地と設立からの年数の条件に合わないため、下書きは作れません。登録した所在地か設立年月に誤りがあるときは、団体の情報を修正してください。");
	assert.equal(
		draftOffer(out("pref", "active_since", "invested"), false, false).note,
		"所在地、活動実績の年数、投資家からの出資の条件に合わないため、下書きは作れません。登録した所在地、活動を始めた時期、投資家からの出資の有無のどれかに誤りがあるときは、団体の情報を修正してください。",
	);
	// 立て替えも難しいとき・受付も終わったときも、理由は応募できない条件だけ
	assert.equal(draftOffer({ ...out("pref"), advance: ADVANCE.advance }, true, false).note, draftOffer(out("pref"), false, false).note);
});

test("団体の種類で応募できない制度: 詳細の文と、下書きの欄の文に「団体の種類」と書く", () => {
	const p = ProgramsFileSchema.parse(read("programs")).programs.find((x) => x.terms.npo === "no" && x.terms.prefs.length === 0 && x.terms.min_employees === null && x.terms.max_age_years === null);
	assert.ok(p);
	const v = gate({ legal_form: "特定非営利活動法人" }, p.terms, p.closes, new Date(Date.UTC(2026, 11, 22)));
	assert.equal(excludedText(v), "あなたの団体は、団体の種類の条件に合わないため対象外です。");
	assert.equal(draftOffer(v, false, false).note, "団体の種類の条件に合わないため、下書きは作れません。登録した団体の種類に誤りがあるときは、団体の情報を修正してください。");
});

test("応募できない制度でも、作ってある下書きは開ける", () => {
	assert.deepEqual(draftOffer(out("members"), false, true), {
		create: false,
		label: "応募書類の下書きを見る",
		note: "活動人数の条件に合わないため、新しい下書きは作れません。前に作った下書きは残っていて、今も見られます。登録した活動人数に誤りがあるときは、団体の情報を修正してください。",
	});
});

test("応募できる制度: 後払いで立て替えが難しいだけなら、条件に合う制度と同じく下書きを作れる", () => {
	for (const v of [FITS, ADVANCE, { ...FITS, ask: [miss("employees")] }]) {
		assert.deepEqual(draftOffer(v, false, false), { create: true, label: "応募書類の下書きを作る", note: null });
		assert.deepEqual(draftOffer(v, false, true), { create: true, label: "応募書類の下書きを見る", note: null });
	}
});

test("後払いで立て替えが難しい制度: 前の回答で選んだおすすめに残っているあいだは、「入れていません」と書かない", () => {
	assert.match(advanceText(false).next, /おすすめの制度には入れていません。$/);
	assert.doesNotMatch(advanceText(true).next, /入れていません/);
	assert.match(advanceText(true).next, /選び直すと/);
});

test("受付が終わった制度: 次回に向けて下書きを作れる", () => {
	assert.deepEqual(draftOffer(ADVANCE, true, false), { create: true, label: "次回に向けて下書きを作る", note: "今回の受付は終わりました。次回の募集に向けて、先に下書きを作れます。" });
	assert.deepEqual(draftOffer(FITS, true, true), { create: true, label: "応募書類の下書きを見る", note: closedText(true).what + closedText(true).next });
});

test("実データ: 見本の団体では、所在地が合わない制度だけ下書きを作れず、後払いの制度は作れる", () => {
	const programs = ProgramsFileSchema.parse(read("programs")).programs;
	const { answers } = SampleSchema.parse(read("sample")).profile;
	const today = jstToday(new Date("2026-12-22T03:00:00Z"));
	const offer = (id: string) => {
		const p = programs.find((x) => x.id === id);
		assert.ok(p, id);
		return draftOffer(gate(answers, p.terms, p.closes, today.date), isClosed(p.closes, today.iso), false);
	};
	assert.match(offer("tohoku-chiiki-kyoso").note ?? "", /^所在地の条件に合わないため、下書きは作れません。/);
	assert.equal(programs.find((x) => x.id === "famima-musubie-start")?.terms.pay, "postpaid");
	assert.equal(offer("famima-musubie-start").create, true);
});
