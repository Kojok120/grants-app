import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applicantUnsure, conditions, gate, type Answers, type Terms } from "../src/shared/gate.ts";
import { addsScope, checkLabel, checkOf, isStated, roundText, sourceLabel, TERM_LABELS } from "../src/shared/check.ts";
import { ProgramsFileSchema, type Program } from "../src/shared/programs.ts";

const T0: Terms = {
	company: "yes",
	npo: "yes",
	nonprofit: "yes",
	voluntary: "yes",
	individual: "yes",
	limits: {},
	prefs: [],
	base_ok_later: false,
	max_age_years: null,
	min_age_years: null,
	min_track_years: null,
	min_employees: null,
	min_members: null,
	needs_equity: false,
	needs_partner: false,
	english: false,
	pay: "unknown",
};
const terms = (p: Partial<Terms>): Terms => ({ ...T0, ...p });
const TODAY = new Date(Date.UTC(2026, 11, 22));
const LLC: Answers = { legal_form: "合同会社", pref: "熊本県", founded: "2023-07", employees: 0, members: 2, invested: false, can_advance_money: false };
const CHECKED: Program["check"] = { state: "checked", unchecked: [], page: "今回の募集", on: "2026-12-16", sources: [] };

test("条件の文: 合う・合わない・要入力・提出前の確認事項・情報を 1 行ずつ出す", () => {
	const t = terms({ prefs: ["熊本県"], max_age_years: 5, min_members: 5, english: true, pay: "prepaid" });
	const cs = conditions({ ...LLC, founded: null }, t, "2027-01-31", TODAY);
	assert.deepEqual(
		cs.map((c) => [c.state, c.text]),
		[
			["info", "会社も応募できる"],
			["ok", "熊本県の団体に限る"],
			["ask", "設立から5年以内"],
			["out", "5人以上で活動"],
			["info", "助成金が先に支払われる (費用の立て替えは不要)"],
			["ready", "応募書類か発表が英語"],
		],
	);
	const out = cs.find((c) => c.state === "out");
	assert.equal(out?.state === "out" ? out.have : null, "2人");
	const ask = cs.find((c) => c.state === "ask");
	assert.equal(ask?.state === "ask" ? ask.key : null, "founded");
});

test("条件の文: 拠点を後から置けばよい制度は、その地域の団体なら合う、ほかなら提出前の確認事項", () => {
	const t = terms({ prefs: ["熊本県"], base_ok_later: true });
	assert.equal(conditions(LLC, t, null, TODAY)[1]?.state, "ok");
	assert.equal(conditions({ ...LLC, pref: "岡山県" }, t, null, TODAY)[1]?.state, "ready");
});

test("条件の文: 会社がほかの団体と組めば応募でき、共同応募も必要な制度は 1 行にまとめる", () => {
	const cs = conditions(LLC, terms({ company: "with_partner", needs_partner: true }), null, TODAY);
	assert.equal(cs.length, 1);
	assert.deepEqual(cs[0]?.terms, ["company", "needs_partner"]);
	assert.equal(cs[0]?.text, "ほかの団体との共同応募が必要");
});

test("条件の文: 活動の開始が未入力でも設立から年数が足りていれば、活動実績の条件は合う", () => {
	const cs = conditions({ ...LLC, founded: "2018-01" }, terms({ min_track_years: 3 }), "2027-03-31", TODAY);
	assert.deepEqual(cs.map((c) => [c.state, c.text]), [["info", "会社も応募できる"], ["ok", "活動実績が3年以上"]]);
});

test("公式ページでの確認: 未確認の一覧にある条件は未確認、要項に記載がない条件は記載がない", () => {
	const t = terms({ company: "unknown", prefs: ["東京都"], pay: "postpaid" });
	const cs = conditions(LLC, t, null, TODAY);
	const check: Program["check"] = { ...CHECKED, state: "partial", unchecked: ["支払い"] };
	assert.deepEqual(
		cs.map((c) => [c.text, checkOf(c, t, check)]),
		[
			["東京都の団体に限る", "checked"],
			["助成金の支払いは後払い (費用の立て替えが必要)", "unchecked"],
			["会社が応募できるかの記載がないため、事務局に確認が必要", "absent"],
		],
	);
});

test("公式ページでの確認: 公式ページを取得できなかった制度は、未確認の一覧になくても未確認", () => {
	const t = terms({ min_members: 5 });
	const c = conditions(LLC, t, null, TODAY)[1];
	assert.ok(c);
	assert.equal(checkOf(c, t, { ...CHECKED, state: "unchecked", page: "取得できず", on: null }), "unchecked");
	assert.equal(checkOf(c, t, CHECKED), "checked");
});

test("公式ページでの確認: 既定の値の項目は要項に記載がない扱い", () => {
	assert.equal(isStated(T0, "company"), true);
	assert.equal(isStated(terms({ company: "unknown" }), "company"), false);
	assert.equal(isStated(T0, "prefs"), false);
	assert.equal(isStated(T0, "pay"), false);
	assert.equal(isStated(terms({ max_age_years: 0 }), "max_age_years"), true);
	assert.equal(isStated(terms({ min_age_years: 0 }), "min_age_years"), false);
	assert.equal(isStated(terms({ english: true }), "english"), true);
});

/** 団体の種類に関わる行だけ [state, 文, 公式ページの記載] */
const rowsFor = (legal_form: string | null, t: Partial<Terms>, check = CHECKED) => {
	const full = terms(t);
	return conditions({ ...LLC, legal_form }, full, null, TODAY).map((c) => [c.state, c.text, checkOf(c, full, check)]);
};

test("団体の種類の条件: 会社でない団体には、その種類の行だけを出す (会社の行は出さない)", () => {
	assert.deepEqual(rowsFor("特定非営利活動法人", { npo: "yes" }), [["ok", "NPO法人が応募できる", "checked"]]);
	assert.deepEqual(rowsFor("特定非営利活動法人", { npo: "no" }), [["out", "NPO法人は応募できない", "checked"]]);
	assert.deepEqual(rowsFor("公益財団法人", { nonprofit: "yes" }), [["ok", "公益財団法人が応募できる", "checked"]]);
	assert.deepEqual(rowsFor("任意団体", { company: "no", voluntary: "yes" }), [["ok", "任意団体が応募できる", "checked"]]);
	assert.deepEqual(rowsFor("個人事業主", { company: "unknown", individual: "no" }), [["out", "個人事業主は応募できない", "checked"]]);
	for (const f of ["合同会社", "株式会社"]) assert.deepEqual(rowsFor(f, { npo: "no", limits: { npo: "X" } }), [["info", "会社も応募できる", "checked"]], f);
	assert.deepEqual(rowsFor("合同会社", { company: "no" }), [["out", "非営利団体・学校・研究者などが対象 (会社は応募できない)", "checked"]]);
});

test("団体の種類の条件: 応募できるか分からなければ、公式ページで確かめる行を出す", () => {
	assert.deepEqual(rowsFor("特定非営利活動法人", { npo: "unknown" }), [["ready", "NPO法人が応募できるかは公式ページで確認", "absent"]]);
	const unsure = (form: string | null, t: Partial<Terms>) => applicantUnsure(form, terms(t));
	assert.equal(unsure("任意団体", { voluntary: "unknown" }), true);
	assert.equal(unsure("任意団体", {}), false);
	assert.equal(unsure("学校法人", { company: "unknown" }), true, "データに無い種類で、会社が応募できるかも分からない制度");
	assert.equal(unsure("学校法人", { company: "no" }), false);
	assert.equal(unsure("株式会社", { company: "unknown" }), true);
	assert.equal(unsure("株式会社", { company: "yes" }), false);
	for (const f of ["", null]) assert.equal(unsure(f, { company: "unknown" }), false);
});

test("団体の種類の条件: データに無い種類は、会社が応募できる制度だけ公式ページで確かめる行を出す", () => {
	assert.deepEqual(rowsFor("社会福祉法人", {}), [["ready", "社会福祉法人が応募できるかは公式ページで確認", "unknown"]]);
	assert.deepEqual(rowsFor("その他", {}), [["ready", "あなたの団体が応募できるかは公式ページで確認", "unknown"]]);
	assert.deepEqual(rowsFor("学校法人", { company: "no" }), [["ok", "非営利団体・学校・研究者などが対象 (会社は応募できない)", "checked"]]);
	assert.deepEqual(rowsFor("学校法人", { company: "unknown" }), []);
	assert.equal(checkLabel("unknown", "今回の募集"), "未確認");
});

test("団体の種類の条件: その種類にだけ加わる条件は、その種類の団体にだけ、提出前の確認事項として出す", () => {
	const limits = { nonprofit: "一般社団法人・一般財団法人は非営利型に限る" };
	assert.deepEqual(rowsFor("一般社団法人", { limits }), [["ok", "一般社団法人が応募できる", "checked"], ["ready", "一般社団法人・一般財団法人は非営利型に限る", "checked"]]);
	assert.deepEqual(rowsFor("特定非営利活動法人", { limits }), [["ok", "NPO法人が応募できる", "checked"]]);
});

test("団体の種類の条件: ほかの団体と組めば応募できる種類は、会社と同じ「共同応募が必要」の行を 1 つだけ出す", () => {
	assert.deepEqual(rowsFor("特定非営利活動法人", { npo: "with_partner" }), [["ready", "ほかの団体との共同応募が必要", "checked"]]);
	const cs = conditions({ ...LLC, legal_form: "特定非営利活動法人" }, terms({ npo: "with_partner", needs_partner: true }), null, TODAY);
	assert.deepEqual(cs.map((c) => c.terms), [["npo", "needs_partner"]]);
	assert.deepEqual(rowsFor("特定非営利活動法人", { company: "with_partner" }), [["ok", "NPO法人が応募できる", "checked"]]);
});

test("団体の種類が未入力: 応募できない種類が 1 つでもある制度は、団体の種類で決まる", () => {
	assert.deepEqual(rowsFor(null, { individual: "no" }), [["ask", "応募できる団体の種類が限られている", "checked"], ["info", "会社も応募できる", "checked"]]);
	assert.deepEqual(rowsFor("", {}), [["info", "会社も応募できる", "checked"]]);
});

test("公式ページでの確認の文: 過去の募集で確かめたものは、そう書く。締め切った募集を「今回の募集」と書かない", () => {
	assert.equal(checkLabel("checked", "今回の募集"), "確認済み");
	assert.equal(checkLabel("checked", "過去の募集"), "過去の募集で確認済み");
	assert.equal(checkLabel("unchecked", "過去の募集"), "記載が見つかっていない");
	assert.equal(checkLabel("unchecked", "取得できず"), "未確認");
	const round = (page: string, closes: string | null) => roundText({ closes, check: { ...CHECKED, page } }, "2026-12-22");
	assert.equal(round("今回の募集", "2026-12-22"), "今回の募集");
	assert.equal(round("今回の募集", "2026-12-02"), "2026年12月2日に締め切った募集");
	assert.equal(round("今回の募集", null), "今回の募集");
	assert.equal(round("取得できず", null), "公式ページを読み込めず、確認できていません");
	assert.equal(roundText({ closes: null, check: { ...CHECKED, page: "取得できず", sources: ["https://example.org/"] } }, "2026-12-22"), "一部の条件は、公式ページで確認できていません");
	assert.equal(round("過去の募集", "2027-02-26"), "過去の募集（今回の募集の条件は、まだ確認できていません）");
});

test("対象の分野は、制度名か概要に同じ言葉があれば出さない", () => {
	const scope = (onlyFor: string | null, name: string, summary: string) => addsScope({ onlyFor, name, summary });
	assert.equal(scope("子どもの体験・読書活動", "子どもゆめ基金", "子どもの体験活動・読書活動の経費を助成する"), false);
	assert.equal(scope("こども食堂", "財団助成事業", "こども食堂の継続と立ち上げを支える助成"), false);
	assert.equal(scope("製品があるスタートアップ", "SusHi Tech Challenge", "スタートアップの英語ピッチ"), true);
	assert.equal(scope(null, "a", "b"), false);
});

test("確認した文書のリンクの文字はホスト名とパス", () => {
	assert.equal(sourceLabel("https://www.example.org/grants/2027/"), "example.org/grants/2027");
	assert.equal(sourceLabel("https://example.org/"), "example.org");
	assert.equal(sourceLabel("https://example.org/%E5%8B%9F%E9%9B%86.pdf"), "example.org/募集.pdf");
	assert.equal(sourceLabel("https://example.org/%E5%8B"), "example.org/%E5%8B");
	assert.equal(sourceLabel("not a url"), "not a url");
});

// 実データ (programs.json) の 220 件で、判定の結果がすべて条件の行に出ることを確かめる
const PROGRAMS = ProgramsFileSchema.parse(JSON.parse(readFileSync(new URL("../src/data/programs.json", import.meta.url), "utf8"))).programs;
const PROFILES: Answers[] = [{}, LLC, { ...LLC, legal_form: "任意団体" }, { ...LLC, legal_form: "社会福祉法人" }, { legal_form: "特定非営利活動法人", pref: "岡山県", founded: "2025-04", active_since: "2023-05", employees: 0, members: 8, invested: false, can_advance_money: false }];

test("実データ: gate の対象外・立て替えが必要・要入力・提出前の確認事項は、すべて条件の一覧に同じ文で出る", () => {
	for (const p of PROGRAMS) {
		for (const a of PROFILES) {
			const cs = conditions(a, p.terms, p.closes, TODAY);
			const v = gate(a, p.terms, p.closes, TODAY);
			assert.deepEqual(cs.filter((c) => c.state === "out").map((c) => c.text), v.out.map((m) => m.rule), p.id);
			assert.deepEqual(cs.filter((c) => c.state === "advance").map((c) => c.text), v.advance.map((m) => m.rule), p.id);
			assert.deepEqual(cs.filter((c) => c.state === "ask").map((c) => c.text), v.ask.map((m) => m.rule), p.id);
			assert.deepEqual(cs.filter((c) => c.state === "ready").map((c) => c.text), v.ready, p.id);
			// 行が 1 つも無いのは、データに無い種類の団体で、応募できるか分からない制度だけ (画面は表を出さず、確認が必要と書く)
			assert.ok(cs.length > 0 || applicantUnsure(a.legal_form, p.terms), `${p.id} の条件が 1 行もない`);
		}
	}
});

test("実データ: 確認したページの値は、どれも画面の書き方を決めてあるもの", () => {
	const known = new Set(["今回の募集", "過去の募集", "制度の説明", "募集の記載なし", "取得できず"]);
	for (const p of PROGRAMS) assert.ok(known.has(p.check.page), `${p.id}: ${p.check.page}`);
});

test("実データ: 未確認の一覧にある名前は、どれも条件の名前として知っているもの", () => {
	const known = new Set(Object.values(TERM_LABELS));
	for (const p of PROGRAMS) for (const u of p.check.unchecked) assert.ok(known.has(u), `${p.id}: ${u}`);
});

test("実データ: 未確認の一覧にある条件は、詳細の画面でも未確認と出る", () => {
	for (const p of PROGRAMS) {
		for (const c of conditions({}, p.terms, p.closes, TODAY)) {
			if (c.terms.some((k) => p.check.unchecked.includes(TERM_LABELS[k]))) assert.equal(checkOf(c, p.terms, p.check), "unchecked", `${p.id}: ${c.text}`);
		}
	}
});
