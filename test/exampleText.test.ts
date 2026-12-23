import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXAMPLE } from "../src/client/exampleText.ts";
import { countBlanks } from "../src/shared/draftDoc.ts";
import { ProgramsFileSchema } from "../src/shared/programs.ts";
import { SampleSchema } from "../src/shared/sample.ts";

const readJson = (rel: string): unknown => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const { programId, programName, title, summary, from, section } = EXAMPLE;
const fix = (what: string) => `入口の応募書類の例の${what}が、見本の下書きと違います。src/client/exampleText.ts を、src/data/sample.json の drafts (programId が ${programId}) から一字も変えずに写し直してください`;

test("入口の応募書類の例: 見本の下書きに、そのままある", () => {
	const draft = SampleSchema.parse(readJson("../src/data/sample.json")).drafts.find((d) => d.draft.programId === programId)?.draft;
	assert.ok(draft, `見本の下書きに ${programId} がありません。src/client/exampleText.ts を、src/data/sample.json の drafts にある別の制度の下書きから写し直してください`);
	assert.equal(title, draft.title, fix("題 (title)"));
	assert.equal(summary, draft.summary, fix("概要 (summary)"));
	const used = new Set(draft.sections.flatMap((s) => s.paragraphs).flatMap((p) => p.quotes.map((q) => q.from)));
	assert.deepEqual(from.filter((x) => !used.has(x)), [], fix("出典 (from。下書きの quotes の from にあるものだけ)"));
	const real = draft.sections[section.no - 1];
	assert.deepEqual([real?.key, real?.heading], [section.key, section.heading], fix("節の番号と名前 (section)"));
	const paragraphs = real?.paragraphs.map((p) => p.text) ?? [];
	for (const p of section.paragraphs) assert.ok(paragraphs.includes(p), `${fix("段落 (section.paragraphs)")}: 「${p.slice(0, 30)}…」`);
	assert.ok(section.paragraphs.some((p) => countBlanks(p) > 0), "要入力の【】が 1 つ以上ある段落を選んでください (入口に「黄色の部分は…」と書いてあるため)");
});

test("入口の応募書類の例: 制度名は programs.json と同じ", () => {
	const p = ProgramsFileSchema.parse(readJson("../src/data/programs.json")).programs.find((x) => x.id === programId);
	assert.equal(programName, p?.name, "src/client/exampleText.ts の programName を、src/data/programs.json の name に合わせてください");
});
