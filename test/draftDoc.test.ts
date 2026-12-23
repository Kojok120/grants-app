import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DraftSchema, SECTION_HEADINGS, SECTION_KEYS, type Draft, type Paragraph, type SectionKey } from "../src/shared/api.ts";
import {
	applyRevision,
	blankCounts,
	blockId,
	changedPlaces,
	checklist,
	countBlanks,
	currentDraft,
	firstQuestions,
	flagTexts,
	hasFlags,
	shown,
	sourcesOf,
	storeDraft,
	StoredDraftSchema,
	textParts,
	undoChange,
	type StoredDraft,
} from "../src/shared/draftDoc.ts";
import { SampleSchema } from "../src/shared/sample.ts";
import { applyChanges, buildSources, type ReviseOutput } from "../worker/lib/draft.ts";
import { program } from "./fixtures.ts";

const SAMPLE = SampleSchema.parse(JSON.parse(readFileSync(new URL("../src/data/sample.json", import.meta.url), "utf8")));
const para = (text: string, more: Partial<Paragraph> = {}): Paragraph => ({ text, kind: "fact", quotes: [{ text: `${text}の出典`, from: "activities" }], blanks: [], flags: { numbers: [], names: [], quotes: [], unsourced: false }, flagged: false, ...more });
const draft = (over: Partial<Draft> = {}): Draft => ({
	programId: "p1",
	title: "題",
	summary: "要約",
	headFlags: { numbers: [], names: [] },
	sections: SECTION_KEYS.map((key) => ({ key, heading: SECTION_HEADINGS[key], paragraphs: [para(`${key}の1`), para(`${key}の2`)] })),
	questions: [],
	notes: [],
	...over,
});
const texts = (d: Draft, key: SectionKey) => d.sections.find((s) => s.key === key)?.paragraphs.map((p) => p.text);

test("「要確認」の印の案内は、題・サマリー・段落のどれかに印があるときだけ", () => {
	assert.equal(hasFlags(draft()), false);
	assert.equal(hasFlags(draft({ headFlags: { numbers: ["80"], names: [] } })), true);
	assert.equal(hasFlags(draft({ sections: [{ key: "overview", heading: "事業の概要", paragraphs: [para("a"), para("b", { flags: { numbers: [], names: [], quotes: [], unsourced: true } })] }] })), true);
});
const block = (s: StoredDraft, key: SectionKey, i: number) => s.sections.find((x) => x.key === key)?.blocks[i];

/** サーバーと同じ関数で修正を当てた応答を作り、画面の側に当てる (今の下書きを送る) */
function revise(s: StoredDraft, changes: [SectionKey, number, string][], head: { title?: string; summary?: string } = {}): StoredDraft {
	const prev = currentDraft(s);
	const out: ReviseOutput = {
		reply: "直しました",
		ask: "次は?",
		title: head.title ?? "",
		summary: head.summary ?? "",
		changes: changes.map(([section, paragraph, text]) => ({ section, paragraph, text, quotes: [], names: [], kind: "plan" })),
	};
	const src = buildSources({ programId: "p1", answers: {}, activities: "", need: "", draft: prev, instruction: "直して" }, program("p1"), "2026-12-22");
	const { draft: next } = applyChanges(prev, out, src);
	const after = applyRevision(s, "直して", { draft: next, reply: out.reply, ask: out.ask }, "2026-12-23T00:00:00Z");
	// 当てた直後の下書きは、返ってきた下書きと同じ
	assert.deepEqual(currentDraft(after), next);
	return after;
}

test("要入力: 【】の中の語に分ける。空の【】は数えない。数は目次・返事とも同じ関数から出る", () => {
	assert.deepEqual(textParts("額は【申請額】、時期は【 購入時期 】です"), [
		{ blank: false, text: "額は" },
		{ blank: true, text: "申請額" },
		{ blank: false, text: "、時期は" },
		{ blank: true, text: "購入時期" },
		{ blank: false, text: "です" },
	]);
	assert.equal(countBlanks("【】と【 】と【"), 0);
	assert.deepEqual(textParts(""), []);
	const d = draft({ title: "【事業名】", sections: draft().sections.map((s) => (s.key === "budget" ? { ...s, paragraphs: [para("【A】【B】"), para("【A】")] } : s)) });
	const n = blankCounts(d);
	assert.deepEqual([n.total, n.head, n.sections.budget, n.sections.team], [4, 1, 3, 0]);
	assert.equal(storeDraft(d, "k", "t").createdBlanks, 4);
});

test("要入力: 見本の 3 件で、サーバーが挙げた blanks と、段落ごとの語が一致する", () => {
	for (const { draft: d } of SAMPLE.drafts) {
		for (const p of d.sections.flatMap((s) => s.paragraphs)) assert.deepEqual(textParts(p.text).filter((x) => x.blank).map((x) => x.text), p.blanks);
		assert.ok(blankCounts(d).total > 0);
	}
});

test("置く形: 作った下書きは元どおりに取り出せ、API の入力の形に合い、書いて読んでも同じ", () => {
	for (const { draft: d } of SAMPLE.drafts) {
		const s = storeDraft(d, "k", "2026-12-22T00:00:00Z");
		assert.deepEqual(currentDraft(s), d);
		assert.deepEqual(StoredDraftSchema.parse(JSON.parse(JSON.stringify(s))), s);
	}
});

test("見本の修正の往復: 返ってきた下書きと同じになり、直した段落だけを元に戻せる", () => {
	const made = SAMPLE.drafts[0]?.draft;
	assert.ok(made);
	const { instruction, response } = SAMPLE.revision;
	const s = applyRevision(storeDraft(made, "k", "t"), instruction, response, "t");
	assert.deepEqual(currentDraft(s), response.draft);
	assert.deepEqual(s.turns.map((t) => t.changed), [response.changes?.map((c) => blockId(c.section, c.paragraph))]);
	const back = undoChange(s, "overview-0", true);
	// 文だけでなく、出典と印も作ったときの段落に戻る
	assert.deepEqual(currentDraft(back), made);
	assert.deepEqual(currentDraft(undoChange(back, "overview-0", false)), response.draft);
	assert.ok(DraftSchema.safeParse(currentDraft(back)).success);
});

test("元に戻してから別の段落の修正を頼むと、戻した文が送られ、戻した所は後からも修正後の文にできる", () => {
	const s1 = undoChange(revise(storeDraft(draft(), "k", "t"), [["overview", 0, "新しい文"]]), "overview-0", true);
	assert.deepEqual(texts(currentDraft(s1), "overview"), ["overviewの1", "overviewの2"]);
	const s2 = revise(s1, [["team", 1, "体制の新しい文"]]);
	assert.deepEqual(texts(currentDraft(s2), "overview"), ["overviewの1", "overviewの2"]);
	assert.deepEqual(texts(currentDraft(undoChange(s2, "overview-0", false)), "overview"), ["新しい文", "overviewの2"]);
	assert.deepEqual(s2.turns.map((t) => t.changed), [["overview-0"], ["team-1"]]);
});

test("同じ段落をもう一度直すと、直前の版だけを覚える。戻してから直したときの直前の版は、戻した文", () => {
	const once = revise(storeDraft(draft(), "k", "t"), [["overview", 0, "2版"]]);
	const twice = revise(once, [["overview", 0, "3版"]]);
	assert.equal(block(twice, "overview", 0)?.edit?.before?.text, "2版");
	assert.deepEqual(texts(currentDraft(undoChange(twice, "overview-0", true)), "overview"), ["2版", "overviewの2"]);
	const afterUndo = revise(undoChange(once, "overview-0", true), [["overview", 0, "3版"]]);
	assert.equal(block(afterUndo, "overview", 0)?.edit?.before?.text, "overviewの1");
	assert.equal(block(afterUndo, "overview", 0)?.edit?.undone, false);
});

test("足した段落: 元に戻すと書類にも次に送る下書きにも入らず、その後の修正・追加とも番号がずれない", () => {
	const added = revise(storeDraft(draft(), "k", "t"), [["overview", 2, "足した文A"], ["overview", 3, "足した文B"]]);
	assert.deepEqual(added.turns[0]?.changed, ["overview-2", "overview-3"]);
	assert.equal(block(added, "overview", 2)?.edit?.before, null);
	const s = undoChange(added, "overview-2", true);
	assert.equal(shown(block(s, "overview", 2) ?? { after: null, edit: null }), null);
	assert.deepEqual(texts(currentDraft(s), "overview"), ["overviewの1", "overviewの2", "足した文B"]);
	// 送った版の 2 番目 (足した文B) を直し、末尾 (3 番目) にもう 1 つ足す
	const next = revise(s, [["overview", 2, "直した文B"], ["overview", 3, "足した文C"]]);
	assert.deepEqual(next.turns[1]?.changed, ["overview-3", "overview-4"]);
	assert.deepEqual(texts(currentDraft(next), "overview"), ["overviewの1", "overviewの2", "直した文B", "足した文C"]);
	assert.equal(block(next, "overview", 3)?.edit?.before?.text, "足した文B");
	// 取り消した追加は、元の位置に戻せる
	assert.deepEqual(texts(currentDraft(undoChange(next, "overview-2", false)), "overview"), ["overviewの1", "overviewの2", "足した文A", "直した文B", "足した文C"]);
});

test("題とサマリー: 送る前と比べて変わっていれば、別々に元に戻せる。印は出ている文のものだけが残る", () => {
	const s0 = storeDraft(draft({ title: "12人の題", headFlags: { numbers: ["12"], names: ["どこにも無い名前"] } }), "k", "t");
	assert.deepEqual([s0.title.after.numbers, s0.summary.after.numbers], [["12"], []]);
	// どちらの文にも見つからない印は、なくさない
	assert.deepEqual([s0.title.after.names, s0.summary.after.names], [["どこにも無い名前"], ["どこにも無い名前"]]);
	const res = { draft: { ...currentDraft(s0), title: "新しい題", summary: "30人の要約", headFlags: { numbers: ["30"], names: [] } }, reply: "", ask: "" };
	const s = applyRevision(s0, "x", res, "t");
	assert.deepEqual(s.turns[0]?.changed, ["title", "summary"]);
	assert.deepEqual(currentDraft(s), res.draft);
	const back = currentDraft(undoChange(s, "title", true));
	assert.deepEqual([back.title, back.summary, back.headFlags.numbers], ["12人の題", "30人の要約", ["12", "30"]]);
	assert.equal(currentDraft(undoChange(s, "summary", true)).summary, "要約");
});

test("文が変わらない返事には、直した印を付けない。出典だけ変わったら入れ替える。直していない所は元に戻せない", () => {
	const s0 = storeDraft(draft(), "k", "t");
	const same = currentDraft(s0);
	const d: Draft = { ...same, sections: same.sections.map((x) => (x.key === "team" ? { ...x, paragraphs: x.paragraphs.map((p) => ({ ...p, quotes: [] })) } : x)) };
	const s = applyRevision(s0, "x", { draft: d }, "t");
	assert.deepEqual(s.turns, [{ instruction: "x", reply: "", ask: "", changed: [] }]);
	assert.deepEqual(currentDraft(s), d);
	assert.equal(block(s, "team", 0)?.edit, null);
	assert.deepEqual(undoChange(s, "team-0", true), s);
});

test("修正箇所の行き先は、題・サマリー・節ごとに 1 つ", () => {
	const s = storeDraft(draft(), "k", "t");
	assert.deepEqual(changedPlaces(s, { changed: ["title", "overview-1", "overview-0", "budget-1"] }), [
		{ id: "title", label: "タイトル" },
		{ id: "overview-0", label: "事業の概要" },
		{ id: "budget-1", label: "資金の使い道" },
	]);
	assert.deepEqual(changedPlaces(s, { changed: [] }), []);
});

test("段落の下: 出典は入力の種類でまとめ、見つからないものは何が見つからないかを挙げる", () => {
	assert.deepEqual(
		sourcesOf([{ text: "a", from: "need" }, { text: "b", from: "profile" }, { text: "c", from: "need" }]),
		[{ label: "使いたい費用", quotes: ["a", "c"] }, { label: "団体の情報", quotes: ["b"] }],
	);
	assert.deepEqual(flagTexts({ numbers: [], names: [], quotes: [], unsourced: false }), []);
	assert.deepEqual(flagTexts({ numbers: ["12", "30"], names: ["A社"] }), ["数字「12」「30」と、名前「A社」は、入力された情報に見つかりません。正しいかご確認ください。"]);
	assert.equal(flagTexts({ numbers: [], names: [], quotes: ["ある文"], unsourced: true }).length, 2);
	assert.ok(flagTexts({ numbers: [], names: [], quotes: ["ある文"], unsourced: false })[0]?.includes("「ある文」"));
});

test("最初の返事の質問は先頭から 3 つまで。提出前の確認事項の最後は、いつも生成AIの利用", () => {
	const q = ["a", "b", "c", "d"].map((x) => ({ q: x, why: "", section: "overview" as const }));
	assert.deepEqual(firstQuestions({ questions: q }), ["a", "b", "c"]);
	const items = checklist(["注記"], { ready: ["応募書類か発表が英語"], ask: [{ key: "members", rule: "5人以上で活動" }] });
	assert.deepEqual(items.map((x) => x.ask ?? null), [null, null, "members", null]);
	assert.ok(items[2]?.text.includes("5人以上で活動"));
	assert.ok(items.at(-1)?.text.includes("生成AI"));
	assert.equal(checklist([], { ready: [], ask: [] }).length, 1);
});

test("添付した資料の名前を、その依頼に残す。添付しなければ項目を作らず、名前の無い前の形の下書きも読める", () => {
	const s = storeDraft(draft(), "k", "t");
	const res = { draft: draft(), reply: "反映しました", ask: "" };
	const old = applyRevision(s, "直して", res, "t");
	assert.equal("files" in (old.turns[0] ?? {}), false);
	const next = applyRevision(old, "資料を反映", res, "t", ["見積書.pdf", "名簿.csv"]);
	assert.deepEqual(next.turns.map((t) => t.files), [undefined, ["見積書.pdf", "名簿.csv"]]);
	assert.deepEqual(StoredDraftSchema.parse(JSON.parse(JSON.stringify(next))), next);
	// 資料を添付できるようになる前に置いた下書き (turns に files が無い)
	const before = { ...JSON.parse(JSON.stringify(s)), turns: [{ instruction: "直して", reply: "直しました", ask: "", changed: ["overview-0"] }] };
	assert.deepEqual(StoredDraftSchema.parse(before).turns, before.turns);
});
