import { test } from "node:test";
import assert from "node:assert/strict";
import { HP_ITEM_MAX } from "../src/shared/api.ts";
import { activitiesText } from "../src/shared/profile.ts";
import { kanjiNumbersIn, locateQuote, nameIn, numbersFitQuote, numbersIn, saysNoEmployees, verifyHp, yearMonthIn, yearsIn, type HpOutput, type Page } from "../worker/lib/hp.ts";

const PAGES: Page[] = [
	{ url: "https://example-npo.jp/", title: "トップ", text: "NPO法人よりみち食堂ネット（架空）\n倉敷市の公民館で、月2回のこども食堂を開いています。" },
	{
		url: "https://example-npo.jp/about/",
		title: "団体概要",
		text: "名称 特定非営利活動法人よりみち食堂ネット（架空）\n所在地 岡山県倉敷市中央1-2-3\n設立 2025年4月\n活動開始 平成30年5月から有志で活動\n会員数 ８名(全員ボランティア。有給の職員はいません)\n© 2019 よりみち食堂ネット",
	},
	{
		url: "https://example-npo.jp/history/",
		title: "はじまり",
		text: "2023年5月、保護者の有志4人で最初のこども食堂を開きました。そのときに来てくれた子どもは11人でした。\n令和7年度は二十四回開き、常勤の職員はいません。",
	},
];

type Field = HpOutput["fields"][number];
const field = (f: Partial<Field> & Pick<Field, "key">): Field => ({ found: true, value: "", url: "", quote: "", note: "", inferred: false, ...f });
const out = (fields: Field[], rest: Partial<HpOutput> = {}): HpOutput => ({
	fields,
	summary: { text: "", quotes: [] },
	need: { text: "", quotes: [] },
	activities: [],
	track: [],
	...rest,
});

test("引用の照合: 空白・全角半角の違いは無視し、指定のページに無ければほかのページを探す", () => {
	assert.equal(locateQuote("所在地　岡山県倉敷市中央1-2-3", "https://example-npo.jp/", PAGES), "https://example-npo.jp/about/");
	assert.equal(locateQuote("会員数 8名", "https://example-npo.jp/about/", PAGES), "https://example-npo.jp/about/");
	assert.equal(locateQuote("会員数 9名", "https://example-npo.jp/about/", PAGES), null);
	assert.equal(locateQuote("倉敷", "https://example-npo.jp/", PAGES), null, "短すぎる引用は根拠にしない");
});

test("年・月の読み取り: 西暦・和暦・区切りの書き方", () => {
	assert.deepEqual(yearsIn("平成30年5月から、令和元年に法人化。2025年"), [2025, 2018, 2019]);
	assert.ok(yearMonthIn("設立 2025年4月", "2025-04"));
	assert.ok(yearMonthIn("設立：2025/04/01", "2025-04"));
	assert.ok(yearMonthIn("平成30年5月から有志で活動", "2018-05"));
	assert.ok(!yearMonthIn("設立 2025年", "2025-04"));
	assert.ok(!yearMonthIn("設立 2025年14月", "2025-04"));
	assert.deepEqual(numbersIn("会員数 ８名、予算1,200万円"), [8, 1200]);
	assert.ok(nameIn("名称 特定非営利活動法人よりみち食堂ネット（架空）", "NPO法人よりみち食堂ネット（架空）"));
	assert.ok(!nameIn("名称 特定非営利活動法人よりみち食堂ネット", "NPO法人あおぞら"));
});

test("HP の照合: 引用が本文にあり値と合うものだけ残し、ほかは理由つきで捨てる", () => {
	const r = verifyHp(
		out([
			field({ key: "orgName", value: "特定非営利活動法人よりみち食堂ネット（架空）", quote: "名称 特定非営利活動法人よりみち食堂ネット（架空）", url: "https://example-npo.jp/about/" }),
			field({ key: "legal_form", value: "NPO法人", quote: "特定非営利活動法人よりみち食堂ネット", url: "https://example-npo.jp/about/" }),
			field({ key: "pref", value: "岡山県", quote: "所在地 岡山県倉敷市中央1-2-3", url: "https://example-npo.jp/about/" }),
			field({ key: "founded", value: "2025-04", quote: "設立 2025年4月", url: "https://example-npo.jp/about/" }),
			field({ key: "active_since", value: "2018-05", quote: "平成30年5月から有志で活動", url: "https://example-npo.jp/about/" }),
			field({ key: "members", value: "9", quote: "会員数 ８名", url: "https://example-npo.jp/about/" }),
			field({ key: "employees", value: "3", quote: "職員3名が常勤", url: "https://example-npo.jp/about/" }),
			field({ key: "invested", value: "maybe", quote: "設立 2025年4月", url: "https://example-npo.jp/about/" }),
			field({ key: "city", found: false, note: "「倉敷市」とあるが区は記載がない" }),
		]),
		PAGES,
	);
	assert.equal(r.fields.orgName?.value, "特定非営利活動法人よりみち食堂ネット（架空）");
	assert.equal(r.fields.legal_form?.value, "特定非営利活動法人");
	assert.equal(r.fields.pref?.value, "岡山県");
	assert.equal(r.fields.founded?.value, "2025-04");
	assert.equal(r.fields.active_since?.value, "2018-05");
	assert.equal(r.fields.members, null);
	assert.equal(r.fields.employees, null);
	assert.equal(r.fields.invested, null);
	assert.deepEqual(r.dropped, [
		{ key: "members", reason: "value_not_in_quote" },
		{ key: "employees", reason: "quote_not_found" },
		{ key: "invested", reason: "invalid_value" },
	]);
	assert.deepEqual(r.notes, [{ key: "city", text: "「倉敷市」とあるが区は記載がない" }]);
});

test("HP の照合: 同じ項目は最初に通ったものだけ。推測した値は引用の存在だけを確かめる。本文に無い語を引いた注記は出さない", () => {
	const r = verifyHp(
		out([
			field({ key: "pref", value: "岡山県", quote: "倉敷市の公民館で", url: "https://example-npo.jp/", inferred: true }),
			field({ key: "pref", value: "広島県", quote: "所在地 岡山県倉敷市中央1-2-3", url: "https://example-npo.jp/about/" }),
			field({ key: "founded", found: false, note: "「2019年」は著作権表示の年" }),
			field({ key: "members", found: false, note: "「会員数 100名」とある" }),
		]),
		PAGES,
	);
	assert.equal(r.fields.pref?.value, "岡山県");
	assert.equal(r.fields.pref?.inferred, true);
	assert.deepEqual(r.notes, []);
});

test("HP の照合: 要約・推測・事業・実績は、本文にある引用が 1 つも無ければ捨てる", () => {
	const r = verifyHp(
		out([], {
			summary: { text: "倉敷市でこども食堂を開く団体", quotes: [{ quote: "月2回のこども食堂を開いています", url: "https://example-npo.jp/" }, { quote: "無い文です無い文です", url: "x" }] },
			need: { text: "冷蔵庫の購入", quotes: [{ quote: "冷蔵庫が足りない", url: "https://example-npo.jp/" }] },
			activities: [
				{ name: "こども食堂", what: "地域の子どもに食事を出す", stage: "実施中", url: "https://example-npo.jp/", quote: "月2回のこども食堂を開いています", target: true },
				{ name: "学習支援", what: "中学生の勉強", stage: "", url: "https://example-npo.jp/", quote: "週1回の学習支援", target: true },
			],
			track: [{ text: "公民館で実施", quote: "倉敷市の公民館で", url: "https://example-npo.jp/" }],
		}),
		PAGES,
	);
	assert.deepEqual(r.summary, { text: "倉敷市でこども食堂を開く団体", sources: [{ quote: "月2回のこども食堂を開いています", url: "https://example-npo.jp/" }] });
	assert.equal(r.need, null);
	assert.deepEqual(r.activities.map((a) => a.name), ["こども食堂"]);
	assert.equal(r.track.length, 1);
	assert.deepEqual(
		r.dropped.map((d) => d.key),
		["need", "activities"],
	);
});

test("従業員がいないと言う文: 数字が無くても 0 と読む。範囲は狭く (過去・常勤だけ・ボランティアスタッフ・理事だけは除く)", () => {
	assert.ok(saysNoEmployees("有給の職員はいません"));
	assert.ok(saysNoEmployees("会員数 8名(全員ボランティア。有給の職員はいません)"));
	assert.ok(saysNoEmployees("スタッフは全員ボランティアです"));
	assert.ok(saysNoEmployees("従業員はおりません。"));
	assert.ok(!saysNoEmployees("職員はいませんでしたが、2024年に2名を雇いました"));
	assert.ok(!saysNoEmployees("常勤の職員はいません"));
	assert.ok(!saysNoEmployees("ボランティアスタッフはいません"));
	assert.ok(!saysNoEmployees("職員がいない日は休みます"));
	assert.ok(!saysNoEmployees("理事は全員ボランティアです"));
	assert.ok(!saysNoEmployees("スタッフは全員ボランティアではありません"));
	assert.ok(!saysNoEmployees("会員数 8名"));
});

test("HP の照合: 従業員 0 人は、雇用している人がいないと言う文を引用していれば通す。0 以外や、範囲の外の言い方は捨てる", () => {
	const about = "https://example-npo.jp/about/";
	const ok = verifyHp(out([field({ key: "employees", value: "0", quote: "会員数 ８名(全員ボランティア。有給の職員はいません)", url: about })]), PAGES);
	assert.equal(ok.fields.employees?.value, 0);
	const three = verifyHp(out([field({ key: "employees", value: "3", quote: "有給の職員はいません", url: about })]), PAGES);
	assert.deepEqual(three.dropped, [{ key: "employees", reason: "value_not_in_quote" }]);
	const regular = verifyHp(out([field({ key: "employees", value: "0", quote: "常勤の職員はいません", url: "https://example-npo.jp/history/" })]), PAGES);
	assert.deepEqual(regular.dropped, [{ key: "employees", reason: "value_not_in_quote" }]);
});

test("数字の照合: 実績の文の数字・年月はすべて引用にあること (和暦・漢数字も数として比べる)", () => {
	assert.deepEqual(kanjiNumbersIn("二十四回、三軒、二〇二五年、十一人"), [24, 3, 2025, 11]);
	assert.ok(numbersFitQuote("2025年度にこども食堂を24回開催", "令和7年度は二十四回開き"));
	assert.ok(numbersFitQuote("2023年5月に保護者の有志4人で開始し、初回は子ども11人が参加", "2023年5月、保護者の有志4人で最初のこども食堂を開きました。そのときに来てくれた子どもは11人でした。"));
	assert.ok(!numbersFitQuote("2023年5月に保護者有志4人で開始し、初回は子ども11人が参加", "そのときに来てくれた子どもは11人でした。"));
	assert.ok(numbersFitQuote("公民館と連携して開催", "公民館と連携"), "数字の無い文は通す");
});

test("HP の照合: 実績の文に引用に無い数字があれば捨てる", () => {
	const history = "https://example-npo.jp/history/";
	const r = verifyHp(
		out([], {
			track: [
				{ text: "2023年5月に保護者有志4人で開始し、初回は子ども11人が参加", quote: "そのときに来てくれた子どもは11人でした。", url: history },
				{ text: "2023年5月に保護者の有志4人で開始し、初回は子ども11人が参加", quote: "2023年5月、保護者の有志4人で最初のこども食堂を開きました。そのときに来てくれた子どもは11人でした。", url: history },
			],
		}),
		PAGES,
	);
	assert.deepEqual(r.track.map((t) => t.text), ["2023年5月に保護者の有志4人で開始し、初回は子ども11人が参加"]);
	assert.deepEqual(r.dropped, [{ key: "track", reason: "value_not_in_quote" }]);
});

test("長い事業と実績: 読み取りの上限で 1 回だけ切り、AI に渡すときにもう一度切られない", () => {
	const url = "https://example-npo.jp/";
	const quote = "倉敷市の公民館で";
	const r = verifyHp(
		out([], {
			activities: [{ name: "名".repeat(80), what: "内".repeat(300), stage: "実施中", target: true, quote, url }],
			track: [{ text: "績".repeat(200), quote, url }],
		}),
		PAGES,
	);
	const [a] = r.activities;
	const [t] = r.track;
	assert.ok(a && t);
	assert.deepEqual([a.name.length, a.what.length, t.text.length], [HP_ITEM_MAX.workName, HP_ITEM_MAX.workWhat, HP_ITEM_MAX.track]);
	const sent = activitiesText({ activities: "", works: [a], track: [t.text] });
	assert.ok(sent.includes(`- ${a.name} (実施中): ${a.what}`) && sent.includes(`- ${t.text}`));
});
