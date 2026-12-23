import { test } from "node:test";
import assert from "node:assert/strict";
import { SECTION_KEYS, type Progress } from "../src/shared/api.ts";
import { DRAFT_CAPTURE, HP_TOTAL, JsonProgress, draftWriting, hpWriting, modelProgress, rankWriting, reviseWriting, scanJson } from "../worker/lib/progress.ts";

// 文字列の中に括弧・引用符・\・全角の文字・絵文字・改行を入れた候補
const TRICKY = ['括弧 } ] { [ を含む', '引用符 " と \\ と \\" を含む', "「こども食堂」【要入力】の全角", "絵文字 🍙 と改行\nと\tタブ", "", "コロン: とカンマ, を含む"];
const PICKS = TRICKY.map((t, i) => ({ id: `p-${i}`, reasons: [t, `理由${i}`], lacking: i % 2 === 0 ? [] : [t], cases: [{ what: t, similarity: "似ている", wid: `W${i}` }] }));

/** {"picks":[…]} を書き、各候補の書き終わりの位置 (文字の位置) を返す */
function picksJson(picks: readonly unknown[]): { text: string; ends: number[] } {
	let text = '{"picks":[';
	const ends: number[] = [];
	picks.forEach((p, i) => {
		if (i > 0) text += ",";
		text += JSON.stringify(p);
		ends.push(text.length);
	});
	text += "]}";
	return { text, ends };
}

test("書きかけの JSON: どこで切れても、書き終えた候補の数は閉じた候補の数と同じ (文字列の中の括弧・引用符・全角を数えない)", () => {
	const { text, ends } = picksJson(PICKS);
	for (let n = 0; n <= text.length; n++) {
		const expected = ends.filter((e) => e <= n).length;
		assert.equal(scanJson(text.slice(0, n)).count("picks/*"), expected, `先頭 ${n} 文字`);
	}
	assert.equal(JSON.parse(text).picks.length, PICKS.length);
});

test("書きかけの JSON: 何度に分けて渡しても、まとめて渡したときと同じ", () => {
	const { text } = picksJson(PICKS);
	const whole = scanJson(text);
	// 決まった並びの長さで切る (1 文字ずつ・3 文字ずつ・不揃い)
	for (const sizes of [[1], [3], [7, 1, 2, 13, 5]]) {
		const s = new JsonProgress();
		let at = 0;
		let k = 0;
		while (at < text.length) {
			const n = sizes[k++ % sizes.length] ?? 1;
			s.feed(text.slice(at, at + n));
			at += n;
		}
		for (const path of ["picks/*", "picks/*/reasons/*", "picks/*/lacking/*", "picks/*/cases/*", "picks"]) assert.equal(s.count(path), whole.count(path), path);
	}
	assert.equal(whole.count("picks/*/reasons/*"), PICKS.length * 2);
	assert.equal(whole.count("picks"), 1);
});

test("書きかけの JSON: \\ で終わるチャンクの次が引用符でも、文字列の終わりと取り違えない", () => {
	const text = JSON.stringify({ picks: [{ id: 'a"}]', reasons: [] }, { id: "b", reasons: [] }] });
	const cut = text.indexOf('\\"') + 1;
	const s = new JsonProgress().feed(text.slice(0, cut));
	assert.equal(s.count("picks/*"), 0);
	s.feed(text.slice(cut));
	assert.equal(s.count("picks/*"), 2);
});

test("書きかけの JSON: 字下げした JSON と、数・真偽・null の要素も数える。書きかけの数は数えない", () => {
	assert.equal(scanJson(JSON.stringify({ picks: PICKS }, null, 2)).count("picks/*"), PICKS.length);
	assert.equal(scanJson('{"a":[1,22,true,null,"x"]}').count("a/*"), 5);
	assert.equal(scanJson('{"a":[1,22').count("a/*"), 1);
	assert.equal(scanJson('{"a":[1,22 ').count("a/*"), 2);
	assert.equal(scanJson("").count("a/*"), 0);
});

test("書きかけの JSON: 決めた場所の文字列の値を取っておく (エスケープを解く)", () => {
	const s = scanJson(JSON.stringify({ sections: [{ paragraphs: [{ text: '"key": "x"' }], key: "overview" }, { paragraphs: [], key: 'a"b' }] }), ["sections/*/key"]);
	assert.deepEqual(s.values("sections/*/key"), ["overview", 'a"b']);
	assert.deepEqual(s.values("sections/*/paragraphs/*/text"), []);
});

test("read-hp の書いている段階: 項目 9 つと、要約・使いたい費用・事業・実績の 4 つ", () => {
	const fields = Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, found: false, value: "", url: "", quote: "", note: "}", inferred: false }));
	const full = JSON.stringify({ fields, summary: { text: "", quotes: [] }, need: { text: "", quotes: [] }, activities: [], track: [] });
	assert.deepEqual(hpWriting(scanJson(full)), { stage: "writing", done: HP_TOTAL, total: 13 });
	const half = JSON.stringify({ fields: fields.slice(0, 4) }).slice(0, -2);
	assert.deepEqual(hpWriting(scanJson(half)), { stage: "writing", done: 4, total: 13 });
	const afterSummary = full.slice(0, full.indexOf('"need"'));
	assert.equal(hpWriting(scanJson(afterSummary)).done, 10);
});

test("rank の書いている段階: 書き終えた候補の数 (選ぶ数より多く書いても数えない) と、その後の見送り・類似する団体の 2 つ", () => {
	const { text, ends } = picksJson(PICKS);
	assert.deepEqual(rankWriting(scanJson(text.slice(0, ends[1])), 8), { stage: "writing", done: 2, total: 10 });
	assert.deepEqual(rankWriting(scanJson(text), 3), { stage: "writing", done: 3, total: 5 });
	const full = JSON.stringify({ picks: PICKS.slice(0, 3), skips: [{ id: "p-9", reason: "後払いのため、費用の立て替えが必要です" }], peers: [{ gid: "W1", what: "子ども食堂" }] });
	assert.deepEqual(rankWriting(scanJson(full.slice(0, full.indexOf('"peers"'))), 8), { stage: "writing", done: 4, total: 10 });
	assert.deepEqual(rankWriting(scanJson(full), 8), { stage: "writing", done: 5, total: 10 });
});

test("draft の作成の書いている段階: 書き終えた節の数と、今書いている節 (題・サマリー・質問のあいだは null)", () => {
	const para = { text: "倉敷市の公民館で、月2回の「こども食堂」を開いています。【利用者数】", quotes: ["月2回"], names: ["倉敷市"], kind: "blank" };
	const out = { title: "題 {", summary: "サマリー ]", sections: SECTION_KEYS.map((key) => ({ paragraphs: [para, para], key })), questions: [{ q: "何人？", why: "", section: "overview" }], notes: [] };
	const text = JSON.stringify(out);
	const at = (n: number) => draftWriting(scanJson(text.slice(0, n), DRAFT_CAPTURE));
	assert.deepEqual(at(text.indexOf('"summary"')), { stage: "writing", done: 0, total: 7, section: null });
	// 各節の中ほど (段落を書いているあいだ) は、その節を書いている
	let from = text.indexOf('"sections"');
	SECTION_KEYS.forEach((key, i) => {
		const inPara = text.indexOf('"paragraphs"', from) + 20;
		assert.deepEqual(at(inPara), { stage: "writing", done: i, total: 7, section: key }, key);
		from = inPara;
	});
	assert.deepEqual(at(text.indexOf('"questions"')), { stage: "writing", done: 7, total: 7, section: null });
	assert.deepEqual(at(text.length), { stage: "writing", done: 7, total: 7, section: null });
});

test("draft の修正の書いている段階: 書き終えた変更の数 (全体の数は分からない)", () => {
	const change = { text: "直した文", quotes: [], names: [], kind: "plan", section: "overview", paragraph: 0 };
	const text = JSON.stringify({ reply: "直しました", changes: [change, change, change], title: "", summary: "", ask: "" });
	assert.deepEqual(reviseWriting(scanJson(text.slice(0, text.lastIndexOf('{"text"')))), { stage: "writing", done: 2, total: null });
	assert.deepEqual(reviseWriting(scanJson(text)), { stage: "writing", done: 3, total: null });
});

test("モデルの途中の出力から進み具合へ: 変わったときだけ渡し、新しい text が始まったら数え直す", () => {
	const got: Progress[] = [];
	const on = modelProgress((p) => got.push(p), (s) => rankWriting(s, 8));
	const { text, ends } = picksJson(PICKS.slice(0, 3));
	on({ type: "thinking" });
	on({ type: "thinking" });
	on({ type: "text_start" });
	for (let i = 0; i < text.length; i += 5) on({ type: "text", delta: text.slice(i, i + 5) });
	assert.deepEqual(
		got.map((p) => (p.stage === "writing" ? `w${p.done}` : p.stage)),
		["thinking", "w0", "w1", "w2", "w3"],
	);
	assert.ok(ends.length === 3);
	// 断られて別のモデルが書き直す: 考える段階に戻り、数え直す
	on({ type: "thinking" });
	on({ type: "text_start" });
	on({ type: "text", delta: text.slice(0, ends[0]) });
	assert.deepEqual(
		got.slice(5).map((p) => (p.stage === "writing" ? `w${p.done}` : p.stage)),
		["thinking", "w0", "w1"],
	);
});
