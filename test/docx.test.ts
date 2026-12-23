import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { strToU8, unzipSync, zipSync } from "fflate";
import { SECTION_HEADINGS, SECTION_KEYS, type Draft, type Paragraph } from "../src/shared/api.ts";
import { buildDocx, CHECK_HEADING, docxFileName, escapeXml, wordParts, type WordInput } from "../src/shared/docx.ts";
import { docxXmlText, readDocx } from "../src/shared/docxRead.ts";
import { applyRevision, currentDraft, PLAN_NOTE, storeDraft, undoChange, type StoredDraft } from "../src/shared/draftDoc.ts";
import { ReadError, tidy, type ReadFailure } from "../src/shared/fileText.ts";
import { SampleSchema } from "../src/shared/sample.ts";

const SAMPLE = SampleSchema.parse(JSON.parse(readFileSync(new URL("../src/data/sample.json", import.meta.url), "utf8")));
const para = (text: string, flags: Partial<Paragraph["flags"]> = {}): Paragraph => ({ text, kind: "fact", quotes: [{ text: "出典の文です", from: "activities" }], blanks: [], flags: { numbers: [], names: [], quotes: [], unsourced: false, ...flags }, flagged: Object.keys(flags).length > 0 });
const draft = (paragraphs: Paragraph[], over: Partial<Draft> = {}): Draft => ({
	programId: "p1",
	title: "題",
	summary: "要約",
	headFlags: { numbers: [], names: [] },
	sections: SECTION_KEYS.map((key) => ({ key, heading: SECTION_HEADINGS[key], paragraphs: key === "overview" ? paragraphs : [para(`${key}の文`)] })),
	questions: [],
	notes: [],
	...over,
});
const store = (d: Draft): StoredDraft => storeDraft(d, "k", "t");
const input = (d: StoredDraft, over: Partial<WordInput> = {}): WordInput => ({ draft: d, program: { name: "こども助成", deadline: "2027年1月18日 23:59" }, org: "よりみち（架空）", checks: ["確認その1"], now: new Date("2026-12-22T10:00:00.123Z"), ...over });
const part = (i: WordInput, path: string): string => wordParts(i)[path] ?? "";
const code = (want: ReadFailure) => (e: unknown) => e instanceof ReadError && e.code === want;

/** 開いた要素が正しく閉じているか。書いてはいけない字や、裸の & が無いか */
function assertWellFormed(xml: string, path: string): void {
	const stack: string[] = [];
	const body = xml.replace(/^<\?xml[^>]*\?>/, "");
	for (const [, close, name, , self] of body.matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g)) {
		if (close) assert.equal(stack.pop(), name, path);
		else if (!self) stack.push(name ?? "");
	}
	assert.deepEqual(stack, [], path);
	assert.doesNotMatch(body.replace(/<\/?[\w:.-]+(?:\s+[\w:.-]+="[^"<]*")*\s*\/?>/g, ""), /[<>]/, path);
	assert.doesNotMatch(body, /&(?!(?:amp|lt|gt|quot);)/, path);
	assert.doesNotMatch(body, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/, path);
}

test("エスケープ: & < > \" と、XML に書けない字", () => {
	assert.equal(escapeXml('A&B <c> "d"'), "A&amp;B &lt;c&gt; &quot;d&quot;");
	assert.equal(escapeXml("a\u0000b\u000bc\u001fd\ufffee\ud842f𠮷\udfb7g\th"), "abcdef𠮷g\th");
});

test("見本の下書き 3 件: どの部品も XML として正しく、読み戻すと画面の下書きと同じ文が同じ順に並ぶ", () => {
	for (const d of SAMPLE.drafts) {
		const s = store(d.draft);
		const i = input(s, { checks: d.draft.notes });
		for (const [path, xml] of Object.entries(wordParts(i))) assertWellFormed(xml, path);
		const lines = tidy(readDocx(buildDocx(i))).split("\n");
		const now = currentDraft(s);
		// AI による提案の段落には、コメントが付く
		const plans = now.sections.some((x) => x.paragraphs.some((p) => p.kind === "plan"));
		assert.deepEqual(lines, [
			"応募書類",
			"制度：こども助成",
			"団体：よりみち（架空）",
			"締切：2027年1月18日 23:59",
			"応募内容のタイトル",
			now.title,
			"応募内容のサマリー",
			now.summary,
			...now.sections.flatMap((x, n) => [`${n + 1}　${x.heading}`, ...x.paragraphs.map((p) => p.text)]),
			CHECK_HEADING,
			`黄色の【】の所は、内容を書き入れて、【】と色を消してください。${plans ? "「要確認」のコメントは、内容を確かめてから削除してください。" : ""}このページは、提出する前に削除してください。`,
			...d.draft.notes,
		]);
	}
});

test("記号や改行の入った文も、そのまま読み戻せる。題の記号は文書の情報にも正しく入る", () => {
	const s = store(draft([para('食費 <月2回> & "軽食"\n2行目')], { title: "A&B<1>" }));
	const i = input(s, { program: { name: "R&D <助成>", deadline: "通年" } });
	for (const [path, xml] of Object.entries(wordParts(i))) assertWellFormed(xml, path);
	const text = readDocx(buildDocx(i));
	for (const t of ['食費 <月2回> & "軽食"\n2行目', "制度：R&D <助成>", "\nA&B<1>\n"]) assert.ok(text.includes(t), t);
	assert.match(part(i, "docProps/core.xml"), /<dc:title>A&amp;B&lt;1&gt;<\/dc:title>/);
});

test("要入力は【】ごと黄色の蛍光ペン。見出しは Word の見出し 1、確認事項の前だけ改ページ", () => {
	const doc = part(input(store(draft([para("利用者は【利用者数】人です。")]))), "word/document.xml");
	assert.match(doc, /<w:r><w:rPr><w:highlight w:val="yellow"\/><\/w:rPr><w:t xml:space="preserve">【利用者数】<\/w:t><\/w:r>/);
	assert.equal(doc.match(/<w:highlight/g)?.length, 1);
	const heads = [...doc.matchAll(/<w:pStyle w:val="Heading1"\/>(<w:pageBreakBefore\/>)?<\/w:pPr><w:r><w:t xml:space="preserve">([^<]*)/g)].map((m) => [m[2], m[1] !== undefined]);
	assert.deepEqual(heads, [["応募内容のタイトル", false], ["応募内容のサマリー", false], ...SECTION_KEYS.map((k, i) => [`${i + 1}　${SECTION_HEADINGS[k]}`, false]), [CHECK_HEADING, true]]);
});

test("見つからない数字などの印は Word のコメントにし、本文には混ぜない。出典は入れない", () => {
	const s = store(draft([para("印なし"), para("99人が利用", { numbers: ["99"], unsourced: true })], { title: "50人の題", headFlags: { numbers: ["50"], names: [] } }));
	const i = input(s);
	const comments = part(i, "word/comments.xml");
	assert.deepEqual([...comments.matchAll(/<w:comment w:id="(\d+)"/g)].map((m) => m[1]), ["0", "1"]);
	assert.match(comments, /要確認：数字「50」は、入力された情報に見つかりません。/);
	assert.match(comments, /要確認：数字「99」は.*根拠になる文が/s);
	const doc = part(i, "word/document.xml");
	assert.match(doc, /<w:commentRangeStart w:id="1"\/><w:r><w:t xml:space="preserve">99人が利用<\/w:t><\/w:r><w:commentRangeEnd w:id="1"\/>/);
	const text = readDocx(buildDocx(i));
	assert.doesNotMatch(text, /見つかりません|出典/);
	assert.match(text, /「要確認」のコメントは、内容を確かめてから削除してください。/);
	// 印や要入力が無ければ、そのことは書かない
	assert.doesNotMatch(readDocx(buildDocx(input(store(draft([para("印なし")]))))), /コメント|黄色/);
});

test("AI による提案の段落は、画面と同じ注記を Word のコメントに残す。印もあれば 1 つのコメントにまとめる", () => {
	const plan = (text: string, flags: Partial<Paragraph["flags"]> = {}): Paragraph => ({ ...para(text, flags), kind: "plan" });
	const i = input(store(draft([para("事実の文"), plan("提案の文"), plan("5回の提案", { numbers: ["5"] })])));
	const comments = part(i, "word/comments.xml").split("<w:comment ").slice(1);
	assert.equal(comments.length, 2);
	assert.ok(comments[0]?.includes(`要確認：${PLAN_NOTE}`));
	assert.ok(comments[1]?.includes("要確認：数字「5」は") && comments[1].includes(PLAN_NOTE));
	assert.ok(!readDocx(buildDocx(i)).includes(PLAN_NOTE), "本文には混ぜない");
});

test("元に戻した所は前の文で書き出し、印も前の文のものになる", () => {
	const before = draft([para("前の文")]);
	const s = applyRevision(store(before), "直して", { draft: draft([para("後の文", { numbers: ["7"] })], { title: "後の題7", headFlags: { numbers: ["7"], names: [] } }), reply: "", ask: "" }, "t");
	assert.match(readDocx(buildDocx(input(s))), /後の題7[\s\S]*後の文/);
	const undone = undoChange(undoChange(s, "overview-0", true), "title", true);
	const text = readDocx(buildDocx(input(undone)));
	assert.match(text, /前の文/);
	assert.doesNotMatch(text, /後の/);
	assert.doesNotMatch(part(input(undone), "word/comments.xml"), /<w:comment /);
});

test("制度や団体名が分からなくても作れる", () => {
	const text = readDocx(buildDocx(input(store(draft([para("文")])), { program: null, org: null })));
	assert.doesNotMatch(text, /制度：|団体：|締切：/);
});

test("ファイル名: 使えない字を除き、長さを抑え、分からないものは省く", () => {
	assert.equal(docxFileName("こども助成", "よりみち（架空）"), "応募書類_こども助成_よりみち（架空）.docx");
	assert.equal(docxFileName('A/B:C*?"<>|\\D\n', "Co. Ltd."), "応募書類_A_B_C_D__Co. Ltd.docx");
	assert.equal(docxFileName(null, null), "応募書類.docx");
	assert.ok(new TextEncoder().encode(docxFileName("制".repeat(300), "団".repeat(300))).length <= 360);
});

// ---------- 読み取り ----------

const doc = (body: string) => `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${body}</w:body></w:document>`;
const p = (inner: string) => `<w:p>${inner}</w:p>`;
const t = (s: string) => `<w:r><w:t>${s}</w:t></w:r>`;

test("Word の読み取り: 段落・改行・タブ・表・文字の参照。設定・消した文・ふりがな・写しは取り出さない", () => {
	const xml = doc(
		[
			p(`<w:pPr><w:tabs><w:tab w:val="left" w:pos="420"/></w:tabs></w:pPr>${t("A &amp; B &#x3042;&#12356; &lt;")}<w:r><w:tab/><w:t xml:space="preserve"> 続き</w:t><w:br/><w:t>次の行</w:t></w:r>`),
			`<w:p w:rsidR="1"/>`,
			p(`${t("残る")}<w:del w:id="1"><w:r><w:delText>消した</w:delText></w:r></w:del><w:ins w:id="2">${t("足した")}</w:ins><w:moveFrom w:id="3">${t("移す前")}</w:moveFrom>`),
			p(`<w:r><w:ruby><w:rt>${t("しょくどう")}</w:rt><w:rubyBase>${t("食堂")}</w:rubyBase></w:ruby></w:r>`),
			`<w:tbl><w:tr><w:tc>${p(t("費目"))}</w:tc><w:tc>${p(t("金額"))}</w:tc></w:tr><w:tr><w:tc>${p(t("冷蔵庫"))}${p(t("(業務用)"))}</w:tc><w:tc>${p(t("28万円"))}</w:tc></w:tr></w:tbl>`,
			`<mc:AlternateContent><mc:Choice>${p(t("枠の中"))}</mc:Choice><mc:Fallback><w:pict>${p(t("枠の中"))}</w:pict></mc:Fallback></mc:AlternateContent>`,
			p(`<w:r><w:instrText>PAGE</w:instrText></w:r>${t("最後")}`),
		].join(""),
	);
	assert.equal(docxXmlText(xml), "A & B あい <\t 続き\n次の行\n\n残る足した\n食堂\n費目\t金額\n冷蔵庫\n(業務用)\t28万円\n枠の中\n最後\n");
});

test("Word の読み取り: 本文の場所が違うものと脚注。パスワードつき・壊れた zip・ほかの zip は断る", () => {
	const rels = '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="/word/document2.xml"/></Relationships>';
	const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
	assert.equal(tidy(readDocx(zip({ "_rels/.rels": rels, "word/document2.xml": doc(p(t("本文"))), "word/footnotes.xml": doc(p(t("脚注"))) }))), "本文\n\n脚注");
	assert.throws(() => readDocx(zip({ "xl/workbook.xml": "<x/>" })), code("broken"));
	assert.throws(() => readDocx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0])), code("password"));
	assert.throws(() => readDocx(strToU8("ただの文字")), code("broken"));
	const whole = zip({ "word/document.xml": doc(p(t("あ".repeat(5000)))) });
	assert.throws(() => readDocx(whole.slice(0, whole.length / 2)), code("broken"));
});

test("zip の中身: 部品の種類と関連づけが、すべて実際のファイルを指す", () => {
	const files = Object.keys(unzipSync(buildDocx(input(store(draft([para("文")]))))));
	const parts = wordParts(input(store(draft([para("文")]))));
	const named = [...(parts["[Content_Types].xml"] ?? "").matchAll(/PartName="\/([^"]+)"/g)].map((m) => m[1]);
	const related = [...(parts["_rels/.rels"] ?? "").matchAll(/Target="([^"]+)"/g)].map((m) => m[1]);
	const inner = [...(parts["word/_rels/document.xml.rels"] ?? "").matchAll(/Target="([^"]+)"/g)].map((m) => `word/${m[1]}`);
	for (const f of [...named, ...related, ...inner]) assert.ok(files.includes(f ?? ""), f);
	assert.equal(files[0], "[Content_Types].xml");
});
