import { test } from "node:test";
import assert from "node:assert/strict";
import type { ProgressWith } from "../src/client/api.ts";
import { draftWaitView, reviseStage } from "../src/client/draftWait.ts";
import { SECTION_HEADINGS, SECTION_KEYS, type DraftPreview, type SectionKey } from "../src/shared/api.ts";

const content = (n: number, title: string | null = "題", summary: string | null = "要約"): DraftPreview => ({
	provisional: { title, summary, sections: SECTION_KEYS.slice(0, n).map((key) => ({ key, heading: SECTION_HEADINGS[key], paragraphs: [] })) },
});
const writing = (done: number, section: SectionKey | null, c = content(done)): ProgressWith<DraftPreview> => ({ stage: "writing", done, total: 7, section, content: c });

test("下書きを待つ画面: 考える → 題とサマリー → 節 → 質問 → 確かめる。目次の印と数は届いたものだけから出る", () => {
	const start = draftWaitView(null);
	assert.deepEqual([start.now, start.count, start.title], ["下書きの内容を考えています", "", null]);
	assert.deepEqual(new Set(start.sections.map((s) => s.state)), new Set(["todo"]));
	assert.equal(draftWaitView(writing(0, null, content(0, null, null))).now, "タイトルとサマリーを書いています");
	const mid = draftWaitView(writing(2, "approach"));
	assert.equal(mid.now, "「取り組みの内容」を書いています");
	assert.equal(mid.count, "7項目のうち2項目を書き終えました");
	assert.deepEqual(mid.sections.map((s) => s.state), ["done", "done", "now", "todo", "todo", "todo", "todo"]);
	assert.equal(draftWaitView(writing(7, null)).now, "団体への質問と、確認事項を書いています");
	assert.equal(draftWaitView({ stage: "verify", content: content(7) }).now, "書いた内容を確かめています");
});

test("下書きを待つ画面: 答え直しで中身が空に戻れば、表示も空に戻る。中身を読めない行でも落ちない", () => {
	const back = draftWaitView({ stage: "thinking", content: content(0, null, null) });
	assert.deepEqual([back.title, back.summary, back.count], [null, null, ""]);
	assert.ok(back.sections.every((s) => s.section === null && s.state === "todo"));
	assert.equal(draftWaitView({ stage: "writing", done: 3, total: 7, section: "team", content: null }).sections[3]?.state, "now");
});

test("読み上げの文は、段階が変わったときだけ変わる (節や数では変わらない)", () => {
	const said = [writing(0, null), writing(2, "approach"), writing(7, null)].map((p) => draftWaitView(p).announce);
	assert.equal(new Set(said).size, 1);
	assert.notEqual(draftWaitView({ stage: "verify", content: null }).announce, said[0]);
	assert.notEqual(reviseStage({ stage: "writing" }), reviseStage({ stage: "verify" }));
	assert.equal(reviseStage(null), reviseStage({ stage: "thinking" }));
});
