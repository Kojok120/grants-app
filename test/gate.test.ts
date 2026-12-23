import { test } from "node:test";
import assert from "node:assert/strict";
import { fullYears, gate, prefOk, refDate, status, type Answers, type Terms } from "../src/shared/gate.ts";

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
	pay: "prepaid",
};
const terms = (p: Partial<Terms>): Terms => ({ ...T0, ...p });
const TODAY = new Date(Date.UTC(2026, 11, 22));
const NPO: Answers = { legal_form: "特定非営利活動法人", pref: "岡山県", founded: "2025-04", employees: 0, members: 8, invested: false, can_advance_money: false };

test("条件のない制度は条件に合う", () => {
	assert.equal(status(gate(NPO, T0, "2027-03-31", TODAY)), "match");
});

test("NPO法人が応募できない制度は対象外。応募できるか分からない・ほかの団体と組めば応募できる制度は、対象外にせず用意として出す", () => {
	const v = gate(NPO, terms({ npo: "no" }), null, TODAY);
	assert.equal(status(v), "excluded");
	assert.deepEqual(v.out, [{ key: "legal_form", rule: "NPO法人は応募できない" }]);
	assert.equal(status(gate({ ...NPO, legal_form: "株式会社" }, terms({ npo: "no" }), null, TODAY)), "match");
	const unknown = gate(NPO, terms({ npo: "unknown" }), null, TODAY);
	assert.equal(status(unknown), "match");
	assert.deepEqual(unknown.ready, ["NPO法人が応募できるかは公式ページで確認"]);
	assert.deepEqual(gate(NPO, terms({ npo: "with_partner", needs_partner: true }), null, TODAY).ready, ["ほかの団体との共同応募が必要"]);
});

test("会社は応募できない制度: 合同会社は対象外、NPO は合う、未入力は未判定", () => {
	const t = terms({ company: "no" });
	const v = gate({ ...NPO, legal_form: "合同会社" }, t, null, TODAY);
	assert.equal(status(v), "excluded");
	assert.equal(v.out[0]?.key, "legal_form");
	assert.equal(status(gate(NPO, t, null, TODAY)), "match");
	assert.equal(status(gate({ ...NPO, legal_form: null }, t, null, TODAY)), "undecided");
	assert.equal(status(gate({ ...NPO, legal_form: "  " }, t, null, TODAY)), "undecided");
});

test("地域: 都府県の書き方の違いを吸収し、ほかの県は対象外", () => {
	assert.ok(prefOk("東京都", ["東京"]));
	assert.ok(prefOk("北海道", ["北海道"]));
	assert.ok(prefOk("岡山県", ["全国"]));
	assert.ok(!prefOk("岡山県", ["熊本県"]));
	assert.ok(!prefOk("岡山県", ["海外"]));
	assert.equal(status(gate(NPO, terms({ prefs: ["熊本県"] }), null, TODAY)), "excluded");
	assert.equal(status(gate(NPO, terms({ prefs: ["熊本県", "岡山県"] }), null, TODAY)), "match");
});

test("地域: 海外の団体に限る制度は国内の団体が対象外", () => {
	const v = gate(NPO, terms({ prefs: ["海外"] }), null, TODAY);
	assert.equal(status(v), "excluded");
	assert.equal(v.out[0]?.rule, "海外の団体に限る");
});

test("地域: 海外で活動すればよい制度は、国内の団体も対象外にしない", () => {
	const v = gate(NPO, terms({ prefs: ["海外"], base_ok_later: true }), null, TODAY);
	assert.equal(status(v), "match");
	assert.deepEqual(v.ready, ["海外に拠点を置くか、そこで活動する予定が必要"]);
});

test("地域: 拠点を後から置けばよい制度は対象外にせず、用意として出す", () => {
	const v = gate(NPO, terms({ prefs: ["東京都"], base_ok_later: true }), null, TODAY);
	assert.equal(status(v), "match");
	assert.deepEqual(v.ready, ["東京都に拠点を置くか、そこで活動する予定が必要"]);
});

test("設立の年数は締切の日で数える", () => {
	assert.equal(fullYears("2025-04", new Date(Date.UTC(2027, 2, 31))), 1);
	assert.equal(fullYears("2025-04", new Date(Date.UTC(2027, 3, 1))), 2);
	assert.equal(fullYears("2025-04", new Date(Date.UTC(2027, 2, 1))), 1);
	assert.deepEqual(refDate("2027-01-18 23:59", TODAY), new Date(Date.UTC(2027, 0, 18)));
	assert.deepEqual(refDate("", TODAY), TODAY);
	assert.deepEqual(refDate(null, TODAY), TODAY);
	assert.throws(() => fullYears("昨年", TODAY));
});

test("設立から 2 年以上の制度: 2025-04 設立は 2027-03 締切では対象外、2027-04 締切なら合う", () => {
	const t = terms({ min_age_years: 2 });
	const v = gate(NPO, t, "2027-03-31", TODAY);
	assert.equal(status(v), "excluded");
	assert.equal(v.out[0]?.have, "締切の時点で1年");
	assert.equal(status(gate(NPO, t, "2027-04-30", TODAY)), "match");
});

test("設立から 5 年以内の制度: ちょうど 5 年は対象外", () => {
	const t = terms({ max_age_years: 5 });
	assert.equal(status(gate({ ...NPO, founded: "2022-01" }, t, "2027-01-31", TODAY)), "excluded");
	assert.equal(status(gate({ ...NPO, founded: "2022-02" }, t, "2027-01-31", TODAY)), "match");
});

test("活動実績: 法人の設立が新しくても、活動の開始が古ければ合う", () => {
	const t = terms({ min_track_years: 3 });
	assert.equal(status(gate({ ...NPO, active_since: "2020-06" }, t, "2027-03-31", TODAY)), "match");
	assert.equal(status(gate({ ...NPO, active_since: "2025-04" }, t, "2027-03-31", TODAY)), "excluded");
});

test("活動実績: 活動の開始が未入力でも、設立から年数が足りていれば合う。足りなければ未判定", () => {
	const t = terms({ min_track_years: 2 });
	assert.equal(status(gate({ ...NPO, founded: "2020-01" }, t, "2027-03-31", TODAY)), "match");
	const v = gate(NPO, t, "2027-03-31", TODAY);
	assert.equal(status(v), "undecided");
	assert.equal(v.ask[0]?.key, "active_since");
});

test("後払い: 立て替えが難しければ、対象外でなく「立て替えが必要」、できれば合う、申請で一部先払いなら用意として出す", () => {
	const hard = gate(NPO, terms({ pay: "postpaid" }), null, TODAY);
	assert.equal(status(hard), "advance");
	assert.deepEqual(hard.out, []);
	assert.deepEqual(hard.advance, [{ key: "can_advance_money", rule: "助成金の支払いは後払い (費用の立て替えが必要)", have: "立て替えが難しいと回答" }]);
	assert.equal(status(gate({ ...NPO, can_advance_money: true }, terms({ pay: "postpaid" }), null, TODAY)), "match");
	const v = gate(NPO, terms({ pay: "postpaid_advance" }), null, TODAY);
	assert.equal(status(v), "match");
	assert.deepEqual(v.ready, ["助成金の支払いは後払い。申請して認められれば、一部を先に受け取れる"]);
});

test("後払いで立て替えが難しい制度: ほかの条件に合わなければ対象外、未入力があっても「立て替えが必要」", () => {
	const both = gate(NPO, terms({ pay: "postpaid", prefs: ["熊本県"] }), null, TODAY);
	assert.equal(status(both), "excluded");
	assert.deepEqual(both.out.map((m) => m.key), ["pref"]);
	assert.equal(both.advance.length, 1);
	const ask = gate({ ...NPO, employees: null }, terms({ pay: "postpaid", min_employees: 1 }), null, TODAY);
	assert.equal(status(ask), "advance");
	assert.equal(ask.ask[0]?.key, "employees");
});

test("賞金・お金の出ない制度は支払いで判定しない", () => {
	assert.equal(status(gate(NPO, terms({ pay: "prize" }), null, TODAY)), "match");
	assert.equal(status(gate(NPO, terms({ pay: "none" }), null, TODAY)), "match");
});

test("従業員・活動人数・出資", () => {
	assert.equal(status(gate(NPO, terms({ min_employees: 1 }), null, TODAY)), "excluded");
	assert.equal(status(gate(NPO, terms({ min_members: 5 }), null, TODAY)), "match");
	assert.equal(status(gate(NPO, terms({ min_members: 10 }), null, TODAY)), "excluded");
	assert.equal(status(gate(NPO, terms({ needs_equity: true }), null, TODAY)), "excluded");
	assert.equal(status(gate({ ...NPO, invested: null }, terms({ needs_equity: true }), null, TODAY)), "undecided");
});

test("会社の応募の記載がない・共同応募・英語は、対象外にせず用意として出す", () => {
	const v = gate({ ...NPO, legal_form: "合同会社" }, terms({ company: "unknown", needs_partner: true, english: true }), null, TODAY);
	assert.equal(status(v), "match");
	assert.deepEqual(v.ready, ["ほかの団体との共同応募が必要", "会社が応募できるかの記載がないため、事務局に確認が必要", "応募書類か発表が英語"]);
});

test("対象外の条件があれば、未入力があっても対象外", () => {
	const v = gate({ ...NPO, employees: null }, terms({ prefs: ["熊本県"], min_employees: 1 }), null, TODAY);
	assert.equal(status(v), "excluded");
	assert.equal(v.ask.length, 1);
});
