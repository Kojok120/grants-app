import { test } from "node:test";
import assert from "node:assert/strict";
import type { ProgressWith } from "../src/client/api.ts";
import { hostOf, hpRows, hpWaitView, shortUrl, toHpUrl } from "../src/client/hpWait.ts";
import { elapsedText, waitView } from "../src/client/wait.ts";
import type { Progress, ReadHpFields, ReadHpPreview } from "../src/shared/api.ts";

const found = <T,>(value: T) => ({ value, quote: "q", url: "https://a.example/", inferred: false });
const at = (p: Progress, pages = 0, fields: Partial<ReadHpFields> = {}): ProgressWith<ReadHpPreview> => ({
	...p,
	content: { pages: Array.from({ length: pages }, (_, i) => ({ url: `https://a.example/${i}`, title: `${i}` })), provisional: { fields, activities: [], track: [] } },
});
const brief = (p: ProgressWith<ReadHpPreview> | null) => hpWaitView(p).steps.map((s) => (s.count ? `${s.state}:${s.count}` : s.state));

test("段階: いまの段階より前は済み、後はこれから。まだの段階の件数は出さない。棒は重みと段階の中の進みで決まる", () => {
	const stages = [
		{ key: "a", label: "A", weight: 1 },
		{ key: "b", label: "B", weight: 3 },
	] as const;
	const v = waitView(stages, { key: "a", done: 1, total: 2, counts: { a: "1件", b: "2件" } });
	assert.deepEqual(v.steps.map((s) => [s.state, s.count]), [["now", "1件"], ["todo", ""]]);
	assert.equal(v.ratio, 0.125);
	assert.equal(waitView(stages, { key: "b", done: 9, total: 3 }).ratio, 1);
	// 全体の数が分からない・0 のときは、その段階の中では進めない
	assert.equal(waitView(stages, { key: "b", done: 9, total: null }).ratio, 0.25);
	assert.equal(waitView(stages, { key: "b", done: 0, total: 0 }).ratio, 0.25);
});

test("read-hp の段階: 取得 → 読み取り → 照合。件数は届いた中身から数える", () => {
	assert.deepEqual(brief(null), ["now", "todo", "todo"]);
	assert.deepEqual(brief(at({ stage: "fetch", done: 0, total: null })), ["now", "todo", "todo"]);
	assert.deepEqual(brief(at({ stage: "fetch", done: 3, total: 12 }, 2)), ["now:3/12ページ", "todo", "todo"]);
	assert.deepEqual(brief(at({ stage: "thinking" }, 11)), ["done:11ページ", "now", "todo"]);
	// 書き終えた項目 (done) には読み取れなかった項目も入るので、値のある行だけを数える
	assert.deepEqual(brief(at({ stage: "writing", done: 3, total: 13 }, 11, { orgName: found("A"), legal_form: null, pref: found("岡山県") })), ["done:11ページ", "now:2項目を読み取りました", "todo"]);
	assert.deepEqual(brief(at({ stage: "verify" }, 11, { orgName: found("A") })), ["done:11ページ", "done:1項目を読み取りました", "now"]);
});

test("read-hp の棒と読み上げ: 進むほど伸び、答え直しで戻る。読み上げは段階が変わったときだけ変わる", () => {
	const rows = [at({ stage: "fetch", done: 0, total: null }), at({ stage: "fetch", done: 6, total: 12 }), at({ stage: "thinking" }), at({ stage: "writing", done: 5, total: 13 }), at({ stage: "writing", done: 13, total: 13 }), at({ stage: "verify" })];
	const views = rows.map(hpWaitView);
	assert.deepEqual(views.map((v) => Math.round(v.ratio * 100)), [0, 13, 25, 52, 95, 95]);
	assert.equal(new Set(views.map((v) => v.announce)).size, 3);
	const back = hpWaitView(at({ stage: "thinking" }, 11));
	assert.equal(back.ratio, 0.25);
	assert.equal(back.steps[1]?.count, "");
});

test("団体の情報の行: 届いていない・読み取れなかった・値がある、を分ける。0 人は値として出す", () => {
	const s = (f: Partial<ReadHpFields>) => Object.fromEntries(hpRows(f).map((r) => [r.label, r.status === "found" ? r.text : r.status]));
	assert.ok(hpRows({}).every((r) => r.status === "waiting"));
	const r = s({ orgName: found("よりみち"), legal_form: null, pref: found("岡山県"), founded: found("2025-04"), employees: found(0), members: null });
	assert.deepEqual(r, { 名称: "よりみち", 団体の種類: "none", 所在地: "岡山県", 設立年月: "2025年4月", 活動を始めた時期: "waiting", 活動人数: "none", 従業員数: "0人" });
	assert.equal(s({ pref: found("岡山県"), city: found("倉敷市") }).所在地, "岡山県倉敷市");
	// 都道府県が読み取れなくても、市区町村がまだなら待つ
	assert.equal(s({ pref: null }).所在地, "waiting");
	assert.equal(s({ pref: null, city: null }).所在地, "none");
});

test("URL の入力: https:// を補い、空は null。表示はホスト名と、読める形のパス", () => {
	assert.equal(toHpUrl("  "), null);
	assert.equal(toHpUrl(" www.a.example/x "), "https://www.a.example/x");
	assert.equal(toHpUrl("HTTP://a.example"), "HTTP://a.example");
	assert.equal(toHpUrl("ftp://a.example"), "ftp://a.example");
	assert.equal(hostOf("https://よりみち.example/about?x=1"), "よりみち.example");
	assert.equal(shortUrl("https://a.example/%E6%B4%BB%E5%8B%95/"), "a.example/活動/");
	assert.equal(shortUrl("https://a.example/%E6%B4"), "a.example/%E6%B4");
});

test("経過の時間", () => {
	assert.deepEqual([-5, 0, 9_999, 24_000, 61_000, 600_000].map(elapsedText), ["0:00", "0:00", "0:09", "0:24", "1:01", "10:00"]);
});
