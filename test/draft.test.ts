import { test } from "node:test";
import assert from "node:assert/strict";
import { DraftRequestSchema, LIMITS, SECTION_KEYS, type Draft, type DraftRequest, type ProgressLine } from "../src/shared/api.ts";
import { isDraftPreview } from "../src/client/api.ts";
import { createPrompt, revisePrompt, runDraft } from "../worker/api/draft.ts";
import { conditions, PAY_TEXT } from "../src/shared/gate.ts";
import { applyChanges, blanksOf, buildDraft, buildSources, checkParagraph, locate, numbersOf, prepText, programText, type DraftOutput, type ReviseOutput } from "../worker/lib/draft.ts";
import { fakeCaller, program, streamingCaller } from "./fixtures.ts";

const NOW = new Date("2026-12-22T03:00:00Z");
const TODAY = "2026-12-22";
const PROGRAM = program("p1", { name: "地域福祉助成", amount: "上限 50 万円", closes: "2027-01-18" });
const REQ: DraftRequest = {
	programId: "p1",
	orgName: "NPO法人よりみち食堂ネット（架空）",
	answers: { legal_form: "特定非営利活動法人", pref: "岡山県", founded: "2025-04", members: 8 },
	activities: "倉敷市の公民館で、月 2 回のこども食堂を開いている。食材は地元の農家からの寄付が中心。",
	need: "食材の保存用の冷蔵庫",
};
const src = buildSources(REQ, PROGRAM, TODAY);

test("数字の取り出し: 全角・桁区切り・先頭の 0 をそろえ、【】の中は数えない", () => {
	assert.deepEqual(numbersOf("２０２５年04月に1,200万円、【相談件数】件、0.5割、0 人"), ["2025", "4", "1200", "0.5", "0"]);
	assert.deepEqual(numbersOf("1つ目は、冷蔵庫の購入です。２つ目は教材です。第3に、送迎を続けます。"), [], "話の順番は事実の数字ではない");
	assert.deepEqual(numbersOf("3つ目の拠点を開きました。会場は2つ目にあたります。これで4番目は達成です。"), ["3", "2", "4"], "事実を数えるもの・文の途中のものは数字として扱う");
	assert.deepEqual(blanksOf("相談は【相談件数】件で、【 開始時期 】から"), ["相談件数", "開始時期"]);
});

test("段落の照合: 入力に無い数字・固有名・引用に印を付け、引用はどの入力にあったかを付ける", () => {
	const ok = checkParagraph({ text: "倉敷市で月2回のこども食堂を開いています。2025年4月に法人になりました。", quotes: ["月 2 回のこども食堂を開いている"], names: ["倉敷市"], kind: "fact" }, src);
	assert.equal(ok.flagged, false);
	assert.deepEqual(ok.quotes, [{ text: "月 2 回のこども食堂を開いている", from: "activities" }]);
	const bad = checkParagraph({ text: "これまでに延べ300人が利用し、山田財団からも支援を受けました。", quotes: ["延べ300人が利用"], names: ["山田財団", "倉敷市"], kind: "fact" }, src);
	assert.deepEqual(bad.flags, { numbers: ["300"], names: ["山田財団"], quotes: ["延べ300人が利用"], unsourced: true });
	assert.equal(bad.flagged, true);
	const blank = checkParagraph({ text: "利用者は【利用者数】人です。", quotes: [], names: [], kind: "plan" }, src);
	assert.equal(blank.kind, "blank");
	assert.deepEqual(blank.blanks, ["利用者数"]);
	assert.equal(blank.flagged, false);
	assert.equal(checkParagraph({ text: "冷蔵庫を買います。", quotes: [], names: [], kind: "blank" }, src).kind, "plan");
});

test("段落の照合: 制度の情報 (金額・締切) と団体の答え (2025-04 → 2025年4月) の数字は使ってよい", () => {
	const p = checkParagraph({ text: "上限50万円の助成を、2027年1月18日の締切までに申請します。会員は8人です。", quotes: [], names: ["地域福祉助成"], kind: "plan" }, src);
	assert.deepEqual(p.flags.numbers, []);
	assert.deepEqual(p.flags.names, []);
});

const OUT: DraftOutput = {
	title: "こども食堂の食材を守る冷蔵庫",
	summary: "倉敷市で月2回のこども食堂を開いています。冷蔵庫を買い、寄付の食材を無駄なく使います。",
	sections: [
		{ key: "problem", paragraphs: [{ text: "寄付の食材を保存できず、捨てることがあります。", quotes: [], names: [], kind: "plan" }] },
		{ key: "overview", paragraphs: [{ text: "倉敷市で月2回のこども食堂を開いています。", quotes: ["月 2 回のこども食堂を開いている"], names: ["倉敷市"], kind: "fact" }, { text: " ", quotes: [], names: [], kind: "plan" }] },
		{ key: "budget", paragraphs: [{ text: "冷蔵庫の購入に【金額】円を使います。", quotes: [], names: [], kind: "blank" }] },
	],
	questions: [{ q: "冷蔵庫の価格はいくらですか", why: "資金の使い道に書く", section: "budget" }, { q: " ", why: "", section: "team" }],
	notes: ["題は仮です", ""],
};

test("下書きの組み立て: 節は決まった 7 つをこの順に。無い節は要入力の段落 1 つ。空の段落・空の質問は落とす", () => {
	const d = buildDraft(OUT, "p1", src);
	assert.deepEqual(
		d.sections.map((s) => s.key),
		[...SECTION_KEYS],
	);
	assert.equal(d.sections[0]?.heading, "事業の概要");
	assert.equal(d.sections[0]?.paragraphs.length, 1);
	assert.deepEqual(d.sections[3]?.paragraphs[0]?.blanks, ["実施体制"]);
	assert.deepEqual(d.sections[5]?.paragraphs[0]?.blanks, ["金額"]);
	assert.equal(d.questions.length, 1);
	assert.deepEqual(d.notes, ["題は仮です"]);
	assert.deepEqual(d.headFlags, { numbers: [], names: [] });
	assert.ok(DraftSchemaOk(d));
});

const DraftSchemaOk = (d: Draft): boolean => DraftRequestSchema.safeParse({ ...REQ, draft: d, instruction: "x" }).success;

test("修正の当て方: 返ってきた段落だけ変え、末尾に足すこともできる。番号の外・空の変更は捨てる。変更前の文を返す", () => {
	const d = buildDraft(OUT, "p1", src);
	const out: ReviseOutput = {
		reply: "直しました",
		ask: "利用者の数を教えてください",
		title: "",
		summary: "",
		changes: [
			{ section: "overview", paragraph: 0, text: "倉敷市の公民館で、月2回のこども食堂を開いています。", quotes: ["倉敷市の公民館で"], names: ["倉敷市"], kind: "fact" },
			{ section: "overview", paragraph: 1, text: "食材は地元の農家からの寄付が中心です。", quotes: ["食材は地元の農家からの寄付が中心"], names: [], kind: "fact" },
			{ section: "problem", paragraph: 5, text: "範囲の外", quotes: [], names: [], kind: "plan" },
			{ section: "team", paragraph: 0, text: " ", quotes: [], names: [], kind: "plan" },
			{ section: "outcome", paragraph: 0.5, text: "整数でない", quotes: [], names: [], kind: "plan" },
		],
	};
	const r = applyChanges(d, out, buildSources({ ...REQ, draft: d, instruction: "公民館のことを書いて" }, PROGRAM, TODAY));
	assert.equal(r.ignored, 3);
	assert.deepEqual(
		r.changes.map((c) => [c.section, c.paragraph, c.before]),
		[
			["overview", 0, "倉敷市で月2回のこども食堂を開いています。"],
			["overview", 1, null],
		],
	);
	assert.equal(r.draft.sections[0]?.paragraphs.length, 2);
	assert.equal(r.draft.sections[1]?.paragraphs[0]?.text, "寄付の食材を保存できず、捨てることがあります。");
	assert.equal(r.draft.title, d.title);
});

test("修正の照合: 前の下書きの数字は使ってよいが、前の下書きで印の付いた数字は引き続き印を付ける", () => {
	const d = buildDraft(
		{ ...OUT, sections: [{ key: "overview", paragraphs: [{ text: "延べ300人が利用しました。月2回開いています。", quotes: [], names: [], kind: "plan" }] }] },
		"p1",
		src,
	);
	assert.deepEqual(d.sections[0]?.paragraphs[0]?.flags.numbers, ["300"]);
	const req = { ...REQ, draft: d, instruction: "短くして" };
	const r = applyChanges(d, { reply: "", ask: "", title: "", summary: "", changes: [{ section: "overview", paragraph: 0, text: "延べ300人、月2回。", quotes: [], names: [], kind: "plan" }] }, buildSources(req, PROGRAM, TODAY));
	assert.deepEqual(r.changes[0]?.after.flags.numbers, ["300"]);
	const told = { ...REQ, draft: d, instruction: "利用者は延べ300人です" };
	const r2 = applyChanges(d, { reply: "", ask: "", title: "", summary: "", changes: [{ section: "overview", paragraph: 0, text: "延べ300人が利用しました。", quotes: ["利用者は延べ300人です"], names: [], kind: "fact" }] }, buildSources(told, PROGRAM, TODAY));
	assert.deepEqual(r2.changes[0]?.after.flags.numbers, []);
	assert.deepEqual(r2.changes[0]?.after.quotes, [{ text: "利用者は延べ300人です", from: "instruction" }]);
});

test("下書きの流れ: 作るときは high、直すときは medium で呼び、修正は変えた段落と返事を返す", async () => {
	const create = fakeCaller([OUT]);
	const r = await runDraft(REQ, PROGRAM, NOW, create.caller, "opus");
	assert.equal(create.seen[0]?.effort, "high");
	assert.ok(create.seen[0]?.user.includes("地域福祉助成"));
	assert.equal(r.body.draft.programId, "p1");
	assert.equal(r.body.changes, undefined);
	const revise = fakeCaller([{ reply: "1 章を直しました", ask: "開始時期は？", title: "新しい題", summary: "", changes: [{ section: "overview", paragraph: 0, text: "倉敷市で、こども食堂を開いています。", quotes: [], names: ["倉敷市"], kind: "plan" }] }]);
	const r2 = await runDraft({ ...REQ, draft: r.body.draft, instruction: "短く" }, PROGRAM, NOW, revise.caller, "opus");
	assert.equal(revise.seen[0]?.effort, "medium");
	assert.ok(revise.seen[0]?.user.includes("[overview-0]"));
	assert.equal(r2.body.reply, "1 章を直しました");
	assert.equal(r2.body.draft.title, "新しい題");
	assert.equal(r2.body.changes?.length, 1);
});

test("下書きの入力: 修正には instruction が必要。前の下書きの制度が違えば断る。資料の文字数に上限", () => {
	const d = buildDraft(OUT, "p1", src);
	assert.equal(DraftRequestSchema.safeParse({ ...REQ, draft: d }).success, false);
	assert.equal(DraftRequestSchema.safeParse({ ...REQ, draft: d, instruction: "  " }).success, false);
	assert.equal(DraftRequestSchema.safeParse({ ...REQ, draft: { ...d, programId: "p2" }, instruction: "x" }).success, false);
	assert.equal(DraftRequestSchema.safeParse({ ...REQ, material: "あ".repeat(30_001) }).success, false);
	assert.equal(DraftRequestSchema.safeParse({ ...REQ, extra: 1 }).success, false);
	assert.equal(DraftRequestSchema.safeParse(REQ).success, true);
});

const PREP = [
	{ item: "100万円以上の使い道と、山田財団との関係を示す", text: "公民館の調理室に、180リットルの冷蔵庫を置きます。" },
	{ item: "体制を決める", text: "  " },
];
const paragraph = (text: string, quotes: string[] = [], names: string[] = []) => ({ text, quotes, names, kind: "fact" as const });

test("準備することへの入力: 作る・直すの両方のプロンプトに入り、見出しは事実でないと書く。書いていない項目は入れない", () => {
	const req = { ...REQ, prep: PREP };
	for (const prompt of [createPrompt(req, PROGRAM, TODAY), revisePrompt({ ...req, draft: buildDraft(OUT, "p1", src), instruction: "短く" }, PROGRAM, TODAY)]) {
		assert.ok(prompt.includes("<prep>\n<entry>\n<heading>100万円以上の使い道と、山田財団との関係を示す</heading>\n<answer>公民館の調理室に、180リットルの冷蔵庫を置きます。</answer>\n</entry>\n</prep>"));
		assert.match(prompt, /<heading> は AI が書いた項目の見出しで、団体の事実ではありません/);
		assert.ok(!prompt.includes("体制を決める"));
		assert.ok(!prompt.includes("change の付いた項目"), "反映するものが無ければ、反映のしかたを書かない");
	}
	assert.ok(!createPrompt(REQ, PROGRAM, TODAY).includes("<prep>"));
	assert.equal(prepText({}), "");
});

test("準備することへの入力の照合: 書いた内容の数字・名前・引用は使え、出典は prep。見出しにだけある数字・名前には印を付ける", () => {
	const s = buildSources({ ...REQ, prep: PREP }, PROGRAM, TODAY);
	const ok = checkParagraph(paragraph("公民館の調理室に180リットルの冷蔵庫を置きます。", ["180リットルの冷蔵庫を置きます"], ["公民館"]), s);
	assert.equal(ok.flagged, false);
	assert.deepEqual(ok.quotes, [{ text: "180リットルの冷蔵庫を置きます", from: "prep" }]);
	const bad = checkParagraph(paragraph("山田財団と100万円を使います。", ["山田財団との関係を示す"], ["山田財団"]), s);
	assert.deepEqual([bad.flags.numbers, bad.flags.names, bad.flags.quotes], [["100"], ["山田財団"], ["山田財団との関係を示す"]]);
});

test("入力の反映: 足した・直した・消した項目を分けて渡す。前の内容は使ってよい事実に入れず、下書きに残った数字と引用にも印を付ける", () => {
	const first = { ...REQ, prep: [{ item: "置き場所", text: "180リットルの冷蔵庫を2台置きます。" }] };
	const d = buildDraft({ ...OUT, sections: [{ key: "overview", paragraphs: [paragraph("180リットルの冷蔵庫を2台置きます。", ["180リットルの冷蔵庫を2台"])] }] }, "p1", buildSources(first, PROGRAM, TODAY));
	assert.equal(d.sections[0]?.paragraphs[0]?.flagged, false);
	const prep = [
		{ item: "体制", text: "当番が記録します。", before: "" },
		{ item: "見通し", text: "来年度も続けます。", before: "検討中です。" },
		{ item: "置き場所", text: "", before: "180リットルの冷蔵庫を2台置きます。" },
	];
	const req = DraftRequestSchema.parse({ ...REQ, prep, draft: d, instruction: "反映してください" });
	const prompt = revisePrompt(req, PROGRAM, TODAY);
	assert.ok(prompt.includes('<entry change="追加">\n<heading>体制</heading>\n<answer>当番が記録します。</answer>\n</entry>'));
	assert.ok(prompt.includes('<entry change="変更">\n<heading>見通し</heading>\n<answer>来年度も続けます。</answer>\n<previous>検討中です。</previous>\n</entry>'));
	assert.ok(prompt.includes('<entry change="削除">\n<heading>置き場所</heading>\n<answer></answer>\n<previous>180'));
	assert.match(prompt, /change の付いた項目を今回反映する/);
	const s = buildSources(req, PROGRAM, TODAY);
	assert.equal(locate("検討中です。", s), null);
	const left = checkParagraph(paragraph("180リットルの冷蔵庫を2台置きます。", ["180リットルの冷蔵庫を2台"]), s);
	// 2 は事業の内容 (月 2 回) にもあるので使える
	assert.deepEqual([left.flags.numbers, left.flags.quotes], [["180"], ["180リットルの冷蔵庫を2台"]]);
});

test("準備することへの入力の上限: 件数と長さ。知らない項目は断る。上限いっぱいでも要求の本文の大きさに収まる", () => {
	const ok = (prep: unknown) => DraftRequestSchema.safeParse({ ...REQ, prep }).success;
	const full = { item: "あ".repeat(LIMITS.prepItem), text: "あ".repeat(LIMITS.prepText) };
	assert.equal(ok(Array(LIMITS.prep).fill(full)), true);
	assert.equal(ok(Array(LIMITS.prep + 1).fill(full)), false);
	assert.equal(ok([{ ...full, text: `${full.text}あ` }]), false);
	assert.equal(ok([{ ...full, before: `${full.text}あ` }]), false);
	assert.equal(ok([{ ...full, extra: 1 }]), false);
	const size = (x: object) => new TextEncoder().encode(JSON.stringify(x)).length;
	const texts = { activities: "あ".repeat(LIMITS.activities), need: "あ".repeat(LIMITS.need) };
	assert.ok(size({ ...REQ, ...texts, prep: Array(LIMITS.prep).fill({ ...full, before: full.text }) }) < LIMITS.bodyBytes);
	assert.ok(size({ ...REQ, ...texts, material: "あ".repeat(LIMITS.material), prep: Array(LIMITS.prep).fill(full) }) < LIMITS.bodyBytes);
});

test("下書きの進み具合: 作るときは書き終えた節の数 / 7 と今書いている節、直すときは書き終えた変更の数", async () => {
	const full: DraftOutput = { ...OUT, sections: SECTION_KEYS.map((key) => ({ key, paragraphs: [{ text: `${key} の段落。「括弧」} と " を含む`, quotes: [], names: [], kind: "plan" }] })) };
	const seen: ProgressLine[] = [];
	const scope = { progress: (p: ProgressLine) => seen.push(p), signal: new AbortController().signal };
	const r = await runDraft(REQ, PROGRAM, NOW, streamingCaller([full], { size: 15 }).caller, "opus", scope);
	const writing = seen.filter((p) => p.stage === "writing");
	assert.equal(seen[0]?.stage, "thinking");
	assert.equal(seen.at(-1)?.stage, "verify");
	assert.deepEqual(
		[...new Set(writing.map((p) => p.section).filter((s) => s))],
		[...SECTION_KEYS],
		"節を順に書いていく",
	);
	const { content: _, ...lastWriting } = writing.at(-1) ?? { stage: "thinking" };
	assert.deepEqual(lastWriting, { stage: "writing", done: 7, total: 7, section: null });
	// 作るときは、書き終えた節が中身に付く (照合の段階には最後の分。結果の節と同じ)
	const sections = seen.map((p) => (isDraftPreview(p.content) ? p.content.provisional.sections.length : -1));
	assert.ok(!sections.includes(-1), "どの行にも中身が付く");
	assert.deepEqual([...new Set(sections)], [0, 1, 2, 3, 4, 5, 6, 7]);
	const last = seen.at(-1)?.content;
	assert.ok(isDraftPreview(last));
	assert.deepEqual(last.provisional.sections, r.body.draft.sections);

	seen.length = 0;
	const change = { section: "overview", paragraph: 0, text: "直した文", quotes: [], names: [], kind: "plan" };
	await runDraft({ ...REQ, draft: r.body.draft, instruction: "短く" }, PROGRAM, NOW, streamingCaller([{ reply: "直しました", ask: "", title: "", summary: "", changes: [change, { ...change, section: "problem" }] }], { size: 10 }).caller, "opus", scope);
	assert.deepEqual(
		seen.map((p) => (p.stage === "writing" ? `${p.done}/${p.total}` : p.stage)),
		["thinking", "0/null", "1/null", "2/null", "verify"],
	);
	assert.ok(seen.every((p) => p.content === undefined), "直すときは中身を流さない");
});

test("引用の照合の元: プロンプトに載せた団体の条件・制度の情報の行は、そのまま引用すれば見つかる (「、」でつないだ条件をまとめて引いても)", () => {
	const req: DraftRequest = { ...REQ, answers: { ...REQ.answers, active_since: "2023-05" } };
	const s = buildSources(req, PROGRAM, TODAY);
	const p = checkParagraph({ text: "2023年5月から活動し、2025年4月に設立しました。", quotes: ["2025年4月設立、2023年5月から活動、8人で活動"], names: [], kind: "fact" }, s);
	assert.deepEqual(p.quotes, [{ text: "2025年4月設立、2023年5月から活動、8人で活動", from: "profile" }]);
	assert.equal(p.flagged, false);
	// プロンプトの「制度」と「団体」の節の行 (事業の内容・使いたい費用の本文を除く) は、どれも照合の元にある
	const prompt = createPrompt(req, PROGRAM, TODAY);
	const section = (name: string): string[] => (prompt.split(`## ${name}\n`)[1] ?? "").split("\n\n")[0]?.split("\n") ?? [];
	const lines = [...section("制度"), ...section("団体").filter((l) => l.startsWith("団体名:") || l.startsWith("条件:"))];
	assert.ok(lines.length >= 6, lines.join(" / "));
	for (const line of lines) assert.notEqual(locate(line, s), null, line);
	assert.equal(locate("制度: 地域福祉助成 (架空財団、助成金)", s), "program");
	assert.equal(locate("締切: 2027年1月18日", s), "program");
	assert.equal(locate("月 2 回のこども食堂を開いている", s), "activities", "事業の内容の引用は、団体の条件ではなく activities に付ける");
});

test("制度の節: 支払いの時期は、制度の詳細の画面と同じ文を渡す。共同応募・英語などの用意が要ることも渡す", () => {
	for (const pay of ["prepaid", "postpaid", "postpaid_advance"] as const) {
		const p = program("p1", { terms: { pay } });
		const shown = conditions(REQ.answers, p.terms, p.closes, new Date(`${TODAY}T00:00:00Z`)).find((c) => c.terms.includes("pay"))?.text;
		assert.equal(shown, PAY_TEXT[pay]);
		const line = `支払い: ${shown}`;
		assert.ok(createPrompt(REQ, p, TODAY).includes(line));
		assert.ok(revisePrompt({ ...REQ, draft: buildDraft(OUT, "p1", src), instruction: "短く" }, p, TODAY).includes(line), "修正のときも渡す");
		assert.equal(locate(line, buildSources(REQ, p, TODAY)), "program", "引用の照合の元にもある");
	}
	assert.ok(programText(program("p1", { terms: { pay: "unknown" } }), TODAY, REQ.answers).includes("支払い: 支払いの時期は分からない"));
	assert.ok(!programText(PROGRAM, TODAY, REQ.answers).includes("応募の前に必要なこと"), "無ければ行を出さない");
	const partner = programText(program("p1", { terms: { needs_partner: true, english: true, pay: "postpaid_advance" } }), TODAY, REQ.answers);
	assert.ok(partner.endsWith("応募の前に必要なこと: ほかの団体との共同応募が必要、応募書類か発表が英語"), "支払いの行と同じことは繰り返さない");
});

test("担当者に向けた文: 質問・注記・修正の返事の「渡された情報」は直す。応募書類の本文は変えない", async () => {
	const body = "参加者に渡した資料と、渡された情報をもとに話し合いました。";
	const d = buildDraft(
		{
			...OUT,
			sections: [{ key: "overview", paragraphs: [{ text: body, quotes: [], names: [], kind: "plan" }] }],
			questions: [{ q: "渡された資料の見積額はいくらですか", why: "渡した情報に無いため", section: "budget" }],
			notes: ["備品が対象になるかは、渡された情報では分かりません。募集要項で確かめてください。"],
		},
		"p1",
		src,
	);
	assert.equal(d.sections[0]?.paragraphs[0]?.text, body);
	assert.deepEqual(d.questions[0], { q: "下書きに使った資料の見積額はいくらですか", why: "下書きに使った情報に無いため", section: "budget" });
	assert.deepEqual(d.notes, ["備品が対象になるかは、下書きに使った情報では分かりません。募集要項で確かめてください。"]);
	const fake = fakeCaller([{ reply: "支払いの時期は、渡された情報では分かりませんでした。", ask: "渡された資料は最新ですか", title: "", summary: "", changes: [] }]);
	const r = await runDraft({ ...REQ, draft: d, instruction: "支払いの時期を書いて" }, PROGRAM, NOW, fake.caller, "opus");
	assert.equal(r.body.reply, "支払いの時期は、下書きに使った情報では分かりませんでした。");
	assert.equal(r.body.ask, "下書きに使った資料は最新ですか");
});
