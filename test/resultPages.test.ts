// 過去の採択先が載っている公式ページへのリンク: 画面に出す文字と、書き出したデータ
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ProgramsFileSchema } from "../src/shared/programs.ts";
import { latestResult, pageText, winnersLabel, winnersNote } from "../src/shared/resultPages.ts";

const url = "https://example.org/r";
const { programs } = ProgramsFileSchema.parse(JSON.parse(readFileSync(new URL("../src/data/programs.json", import.meta.url), "utf8")));

test("賞は受賞者、ほかは採択先と書く", () => {
	assert.equal(winnersLabel("賞"), "過去の受賞者");
	assert.equal(winnersLabel("助成金"), "過去の採択先");
	assert.match(winnersNote("賞"), /受賞/);
	assert.match(winnersNote("委託"), /採択/);
});

test("リンクの文字は年度や回の名前。1 つにまとまったページは「一覧」", () => {
	assert.equal(pageText({ label: "第38回", url }), "第38回");
	assert.equal(pageText({ label: null, url }), "一覧");
});

test("制度を探すの一覧には、いちばん新しいページを短い名前で 1 つだけ出す。ページが無ければ何も出さない", () => {
	assert.deepEqual(latestResult({ kind: "補助金", resultPages: [{ label: "2025年度 第6回", url }, { label: "2025年度 第5回", url: `${url}5` }] }), { text: "2025年度", url });
	assert.deepEqual(latestResult({ kind: "助成金", resultPages: [{ label: null, url }] }), { text: "一覧", url });
	assert.equal(latestResult({ kind: "助成金", resultPages: [] }), null);
});

test("全件: リンクは https か http の別々のページ。まとまったページは 1 件だけ、年度ごとのページは名前が重ならず、新しい順", () => {
	const linked = programs.filter((p) => p.resultPages.length > 0);
	assert.ok(linked.length >= 100, `リンクのある制度 ${linked.length} 件`);
	for (const p of linked) {
		assert.ok(p.resultPages.every((x) => /^https?:\/\//.test(x.url)), p.id);
		assert.equal(new Set(p.resultPages.map((x) => x.url)).size, p.resultPages.length, `${p.id} 同じページが 2 回`);
		if (p.resultPages.length > 1) {
			const labels = p.resultPages.map((x) => x.label);
			assert.ok(labels.every((x) => x !== null), `${p.id} 一覧と年度ごとが混じっている`);
			assert.equal(new Set(labels).size, labels.length, `${p.id} ${labels.join()}`);
			// 令和は西暦に直して比べる。回の番号も大きいほど新しい
			const order = labels.map((x) => { const r = /令和(\d+)/.exec(x ?? ""); return r ? 2018 + Number(r[1]) : Number(/\d+/.exec(x ?? "")?.[0]); });
			assert.deepEqual(order, order.toSorted((a, b) => b - a), `${p.id} ${labels.join()}`);
		}
		// 一覧の列 (112px) に収まる長さ
		assert.ok((latestResult(p)?.text.length ?? 0) <= 8, `${p.id} ${latestResult(p)?.text}`);
	}
});
