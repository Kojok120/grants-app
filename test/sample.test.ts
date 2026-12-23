import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ACTIVITY_STAGES } from "../src/shared/api.ts";
import { ProgramsFileSchema } from "../src/shared/programs.ts";
import { SampleSchema } from "../src/shared/sample.ts";
import { isPolite, relativeDateWords } from "../worker/lib/wording.ts";
import { BudgetError, budgetedCaller, buildSample, describeSample, DRAFTS, PagesSchema, REVISE_INSTRUCTION } from "../scripts/sample/build.ts";
import type { DraftOutput, ReviseOutput } from "../worker/lib/draft.ts";
import type { HpOutput } from "../worker/lib/hp.ts";
import type { RankOutput } from "../worker/lib/rank.ts";
import { fakeCaller, program } from "./fixtures.ts";

const NOW = new Date("2026-12-22T03:00:00Z");
const readJson = (rel: string): unknown => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const PAGES = PagesSchema.parse(readJson("../scripts/sample/hp-pages.json"));
const ABOUT = "https://yorimichi-shokudo.example/about/";
const PROGRAMS = ["p1", "p2", "p3", "p4"].map((id) => program(id));

const hpOut: HpOutput = {
	fields: [
		{ key: "orgName", found: true, value: "特定非営利活動法人よりみち食堂ネット", url: ABOUT, quote: "名称 特定非営利活動法人よりみち食堂ネット", note: "", inferred: false },
		{ key: "legal_form", found: true, value: "特定非営利活動法人", url: ABOUT, quote: "名称 特定非営利活動法人よりみち食堂ネット", note: "", inferred: false },
		{ key: "pref", found: true, value: "岡山県", url: ABOUT, quote: "所在地 岡山県倉敷市", note: "", inferred: false },
		{ key: "founded", found: true, value: "2025-04", url: ABOUT, quote: "設立 2025年4月", note: "", inferred: false },
		{ key: "members", found: true, value: "8", url: ABOUT, quote: "会員数 8名", note: "", inferred: false },
		{ key: "invested", found: false, value: "", url: "", quote: "", note: "", inferred: false },
	],
	summary: { text: "倉敷市の公民館で、こども食堂と中学生の学習支援を開いている。", quotes: [{ quote: "月2回のこども食堂と、週1回の中学生の学習支援", url: PAGES[0]?.url ?? "" }] },
	need: { text: "業務用の冷蔵庫と学習支援の教材", quotes: [{ quote: "業務用の冷蔵庫を置きたいと考えています", url: "" }] },
	activities: [],
	track: [],
};
const rankOut: RankOutput = {
	picks: ["p2", "p1", "p3", "p4"].map((id) => ({ id, reasons: [`この制度は ${id} のねらいに合います`], lacking: [], cases: [] })),
	skips: [],
	peers: [],
};
const draftOut = (title: string): DraftOutput => ({
	title,
	summary: "こども食堂の冷蔵庫",
	sections: [{ key: "overview", paragraphs: [{ text: "倉敷市の公民館で、こども食堂を開いています。", quotes: [], names: ["倉敷市"], kind: "plan" }] }],
	questions: [],
	notes: [],
});
const reviseOut: ReviseOutput = {
	reply: "冒頭の2文で、誰に何をするかを書きました。",
	changes: [{ section: "overview", paragraph: 0, text: "倉敷市の小中学生に、食事と学びの場を出します。公民館で開いています。", quotes: [], names: ["倉敷市"], kind: "plan" }],
	title: "",
	summary: "",
	ask: "利用者の数を教えてください。",
};

const families = { read: "sonnet", rank: "sonnet", draft: "opus" } as const;

test("見本の流れ: HP → 団体の情報 (立て替えは難しい・出どころは見本) → rank → 上位 3 件の下書き → 1 件目の修正 1 往復", async () => {
	const fake = fakeCaller([hpOut, rankOut, draftOut("d1"), draftOut("d2"), draftOut("d3"), reviseOut]);
	const s = await buildSample({ pages: PAGES, programs: PROGRAMS, winners: new Map(), caller: fake.caller, families, now: NOW });
	assert.equal(s.createdAt, "2026-12-22");
	assert.equal(s.url, "https://yorimichi-shokudo.example/");
	assert.equal(s.profile.orgName, "特定非営利活動法人よりみち食堂ネット");
	assert.equal(s.profile.hpUrl, "https://yorimichi-shokudo.example/");
	assert.equal(s.profile.source, "sample");
	assert.deepEqual(s.profile.answers, { legal_form: "特定非営利活動法人", pref: "岡山県", founded: "2025-04", active_since: null, employees: null, members: 8, invested: null, can_advance_money: false });
	assert.equal(s.profile.activities, "倉敷市の公民館で、こども食堂と中学生の学習支援を開いている。");
	// 下書きはおすすめの順に 3 件。モデルには系統どおりに頼む
	assert.equal(DRAFTS, 3);
	assert.deepEqual(s.drafts.map((d) => [d.draft.programId, d.draft.title]), [["p2", "d1"], ["p1", "d2"], ["p3", "d3"]]);
	assert.deepEqual(fake.seen.map((r) => [r.endpoint, r.family]), [["read-hp", "sonnet"], ["rank", "sonnet"], ["draft", "opus"], ["draft", "opus"], ["draft", "opus"], ["draft", "opus"]]);
	// 下書きの入力に団体名と、rank と同じ費用の立て替えの答えが入る
	assert.ok(fake.seen[2]?.user.includes("団体名: 特定非営利活動法人よりみち食堂ネット"));
	assert.ok(fake.seen[2]?.user.includes("費用の立て替えは難しい"));
	// 修正は 1 件目に当て、依頼の文を渡す
	assert.equal(s.revision.instruction, REVISE_INSTRUCTION);
	assert.ok(fake.seen[5]?.user.includes(REVISE_INSTRUCTION));
	assert.equal(s.revision.response.draft.programId, "p2");
	assert.equal(s.revision.response.changes?.[0]?.before, "倉敷市の公民館で、こども食堂を開いています。");
	assert.ok(SampleSchema.safeParse(JSON.parse(JSON.stringify(s))).success);
	assert.ok(describeSample(s, PROGRAMS, NOW).some((l) => l.startsWith("下書き 3: 制度p3")));
});

test("見本の流れ: おすすめが 1 件なら下書きも 1 件。0 件なら止める", async () => {
	const one = fakeCaller([hpOut, { ...rankOut, picks: rankOut.picks.slice(0, 1) }, draftOut("d1"), reviseOut]);
	const s = await buildSample({ pages: PAGES, programs: PROGRAMS, winners: new Map(), caller: one.caller, families, now: NOW });
	assert.equal(s.drafts.length, 1);
	const none = fakeCaller([hpOut, { ...rankOut, picks: [] }]);
	await assert.rejects(buildSample({ pages: PAGES, programs: PROGRAMS, winners: new Map(), caller: none.caller, families, now: NOW }), /0 件/);
});

test("額の上限: 使った額 + 次の呼び出しの最大の見込みが上限を超えるなら、呼ばずに止める", async () => {
	const fake = fakeCaller([hpOut]);
	const small = budgetedCaller(fake.caller, 0.0001);
	await assert.rejects(buildSample({ pages: PAGES, programs: PROGRAMS, winners: new Map(), caller: small.caller, families, now: NOW }), BudgetError);
	assert.equal(fake.seen.length, 0);
	assert.equal(small.spent(), 0);
	const ok = budgetedCaller(fakeCaller([hpOut, rankOut]).caller, 2);
	await assert.rejects(buildSample({ pages: PAGES, programs: PROGRAMS, winners: new Map(), caller: ok.caller, families, now: NOW }));
	// 偽物の 1 回は 0.01 USD。read-hp と rank の 2 回で 0.02、3 回目 (draft) は答えが無いので失敗し、見込みの額を足す
	assert.ok(ok.spent() > 0.02);
});

test("見本のデータ (src/data/sample.json): 形が合い、ページは架空のドメイン (.example) だけ", () => {
	const s = SampleSchema.parse(readJson("../src/data/sample.json"));
	assert.ok(s.readHp.pages.length > 0);
	assert.ok(s.readHp.pages.every((p) => new URL(p.url).hostname.endsWith(".example")));
	assert.equal(s.profile.source, "sample");
	assert.equal(s.profile.answers.can_advance_money, false);
	assert.equal(s.drafts.length, Math.min(DRAFTS, s.rank.picks.length));
});

test("見本のデータ: rank の 4 節の分 (見送りは勧める制度と重ならない・類似する団体の制度は programs.json にある)。文に作った日を前提にした言葉が無い", () => {
	const s = SampleSchema.parse(readJson("../src/data/sample.json"));
	const ids = new Set(ProgramsFileSchema.parse(readJson("../src/data/programs.json")).programs.map((p) => p.id));
	const picked = new Set(s.rank.picks.map((p) => p.id));
	assert.ok(s.rank.picks.length > 0 && s.rank.picks.length <= 8);
	assert.ok(s.rank.skips.length <= 6 && s.rank.skips.every((x) => ids.has(x.id) && !picked.has(x.id)));
	assert.ok(s.rank.peers.length <= 4 && s.rank.peers.every((p) => p.awards.length > 0 && p.awards.every((a) => ids.has(a.programId))));
	const sentences = [...s.rank.picks.flatMap((p) => p.reasons), ...s.rank.skips.map((x) => x.reason)];
	assert.deepEqual(sentences.filter((x) => !isPolite(x)), [], "理由はです・ます調");
	const texts = [...sentences, ...s.rank.picks.flatMap((p) => [...p.lacking, ...p.cases.map((c) => c.what)]), ...s.rank.peers.map((p) => p.what)];
	assert.deepEqual(texts.filter((x) => relativeDateWords(x).length > 0), []);
	assert.ok(s.readHp.activities.every((a) => a.stage === "" || ACTIVITY_STAGES.some((x) => x === a.stage)));
});
