// 下書きを Word 形式 (.docx) にする純粋関数。中身は、いま画面に出ている下書き (currentDraft。元に戻した所は前の文)。
// 要入力は【語】のまま黄色の蛍光ペン。見つからない数字などの印は、本文と紛れないように Word のコメントにする。
// 「提出前の確認事項」は最後に改ページして入れ、提出前に消すものを書く。出典は入れない
import { strToU8, zipSync } from "fflate";
import { blankCounts, currentDraft, flagTexts, paragraphNotes, shown, textParts, type StoredDraft } from "./draftDoc.ts";

export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export interface WordInput {
	draft: StoredDraft;
	/** 制度名と締切の文。制度がデータから無くなっていれば null */
	program: { name: string; deadline: string } | null;
	/** 団体名 (見本には「（架空）」を付けたもの)。未入力なら null */
	org: string | null;
	/** 提出前の確認事項 (checklist の文) */
	checks: readonly string[];
	now: Date;
}

// ---------- XML ----------

/** XML に書ける形にする。書けない字 (制御文字・片方だけのサロゲート) は除く */
export const escapeXml = (s: string): string =>
	s
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";
const WML = "application/vnd.openxmlformats-officedocument.wordprocessingml";

/** 文字のまとまり。改行は Word の改行にする */
function run(text: string, props = ""): string {
	const body = text
		.split(/\r\n?|\n/)
		.map((line) => `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`)
		.join("<w:br/>");
	return `<w:r>${props && `<w:rPr>${props}</w:rPr>`}${body}</w:r>`;
}
/** 本文。要入力の語は【】ごと黄色の蛍光ペン */
const runs = (text: string): string =>
	textParts(text)
		.map((p) => (p.blank ? run(`【${p.text}】`, '<w:highlight w:val="yellow"/>') : run(p.text)))
		.join("");
const para = (style: string, content: string, props = ""): string => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${props}</w:pPr>${content}</w:p>`;

// ---------- 書式 ----------

const MINCHO = '<w:rFonts w:ascii="游明朝" w:hAnsi="游明朝" w:eastAsia="游明朝" w:cs="Times New Roman"/>';
const GOTHIC = '<w:rFonts w:ascii="游ゴシック" w:hAnsi="游ゴシック" w:eastAsia="游ゴシック" w:cs="Arial"/>';
/** 行の高さの下限 (20 分の 1 ポイント)。游明朝は字の上下の余白が大きいので、倍数でなく高さで決める */
const lines = (height: number, before: number, after: number): string => `<w:spacing w:before="${before}" w:after="${after}" w:line="${height}" w:lineRule="atLeast"/>`;
const size = (halfPoints: number): string => `<w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/>`;
/** Word に初めからある名前 (heading 1 など) には、custom を付けない。heading 1 はナビゲーションに出る */
const style = (id: string, name: string, pPr: string, rPr: string, more = "", custom = false): string =>
	`<w:style w:type="paragraph"${custom ? ' w:customStyle="1"' : ""} w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${more}<w:qFormat/><w:pPr>${pPr}</w:pPr><w:rPr>${rPr}</w:rPr></w:style>`;

const STYLES = `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${MINCHO}${size(22)}<w:lang w:val="en-US" w:eastAsia="ja-JP" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/><w:uiPriority w:val="99"/><w:semiHidden/></w:style>
${style("Title", "Title", lines(480, 0, 160), `${GOTHIC}<w:b/>${size(36)}`, '<w:next w:val="Normal"/>')}
${style("Heading1", "heading 1", `<w:keepNext/><w:keepLines/>${lines(400, 400, 120)}<w:outlineLvl w:val="0"/>`, `${GOTHIC}<w:b/>${size(26)}`, '<w:next w:val="BodyText"/>')}
${style("BodyText", "Body Text", `${lines(400, 0, 120)}<w:ind w:firstLineChars="100" w:firstLine="220"/><w:jc w:val="both"/>`, "")}
${style("Subject", "応募内容のタイトル", lines(440, 0, 120), `${GOTHIC}<w:b/>${size(28)}`, "", true)}
${style("About", "制度と団体", lines(340, 0, 0), `${GOTHIC}${size(21)}`, "", true)}
${style("CheckNote", "確認事項の説明", lines(340, 0, 160), `${GOTHIC}${size(20)}`, "", true)}
${style("CheckItem", "確認事項", `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>${lines(340, 0, 80)}`, `${GOTHIC}${size(20)}`, "", true)}
<w:style w:type="paragraph" w:styleId="CommentText"><w:name w:val="annotation text"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="99"/><w:rPr>${GOTHIC}${size(20)}</w:rPr></w:style>
<w:style w:type="character" w:styleId="CommentReference"><w:name w:val="annotation reference"/><w:uiPriority w:val="99"/><w:rPr>${size(18)}</w:rPr></w:style>
</w:styles>`;

const NUMBERING = `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="□"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="420" w:hanging="420"/></w:pPr><w:rPr>${GOTHIC}</w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
/** compatibilityMode 15 が無いと、Word が「互換モード」で開く */
const SETTINGS = `${HEAD}<w:settings ${W}><w:characterSpacingControl w:val="compressPunctuation"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat><w:themeFontLang w:val="en-US" w:eastAsia="ja-JP"/></w:settings>`;
const font = (name: string, alt: string, panose: string, family: string): string =>
	`<w:font w:name="${name}"><w:altName w:val="${alt}"/><w:panose1 w:val="${panose}"/><w:charset w:val="80"/><w:family w:val="${family}"/><w:pitch w:val="variable"/></w:font>`;
const FONTS = `${HEAD}<w:fonts ${W}>${font("游明朝", "Yu Mincho", "02020400000000000000", "roman")}${font("游ゴシック", "Yu Gothic", "020B0400000000000000", "swiss")}</w:fonts>`;

const PARTS = [
	{ name: "document", type: `${WML}.document.main+xml` },
	{ name: "styles", type: `${WML}.styles+xml` },
	{ name: "numbering", type: `${WML}.numbering+xml` },
	{ name: "settings", type: `${WML}.settings+xml` },
	{ name: "fontTable", type: `${WML}.fontTable+xml` },
	{ name: "comments", type: `${WML}.comments+xml` },
];
const TYPES = `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${PARTS.map((p) => `<Override PartName="/word/${p.name}.xml" ContentType="${p.type}"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
const rels = (xs: readonly { type: string; target: string }[]): string =>
	`${HEAD}<Relationships xmlns="${PKG}/relationships">${xs.map((x, i) => `<Relationship Id="rId${i + 1}" Type="${x.type}" Target="${x.target}"/>`).join("")}</Relationships>`;
const ROOT_RELS = rels([
	{ type: `${REL}/officeDocument`, target: "word/document.xml" },
	{ type: `${PKG}/relationships/metadata/core-properties`, target: "docProps/core.xml" },
]);
const DOC_RELS = rels(PARTS.slice(1).map((p) => ({ type: `${REL}/${p.name}`, target: `${p.name}.xml` })));

/** A4、余白 25mm */
const SECTION = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418" w:header="851" w:footer="851" w:gutter="0"/></w:sectPr>';

const AUTHOR = "助成金太郎";
export const CHECK_HEADING = "提出前の確認事項（提出前に削除するページ）";

// ---------- 組み立て ----------

/** .docx の中のファイル (場所 → XML) */
export function wordParts({ draft: s, program, org, checks, now }: WordInput): Record<string, string> {
	const d = currentDraft(s);
	const date = now.toISOString().replace(/\.\d{3}Z$/, "Z");
	const comments: string[] = [];
	/** 文と、確認が要る理由 (あれば文の全体にコメントを付ける) */
	const marked = (text: string, flags: readonly string[]): string => {
		if (flags.length === 0) return runs(text);
		const id = comments.length;
		const body = flags.map((t, i) => para("CommentText", `${i === 0 ? '<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:annotationRef/></w:r>' : ""}${run(i === 0 ? `要確認：${t}` : t)}`));
		comments.push(`<w:comment w:id="${id}" w:author="${AUTHOR}" w:date="${date}" w:initials="要">${body.join("")}</w:comment>`);
		return `<w:commentRangeStart w:id="${id}"/>${runs(text)}<w:commentRangeEnd w:id="${id}"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${id}"/></w:r>`;
	};
	const h1 = (text: string, props = ""): string => para("Heading1", run(text), props);
	const body = [
		para("Title", run("応募書類")),
		...(program ? [para("About", run(`制度：${program.name}`))] : []),
		...(org === null ? [] : [para("About", run(`団体：${org}`))]),
		...(program ? [para("About", run(`締切：${program.deadline}`))] : []),
		h1("応募内容のタイトル"),
		para("Subject", marked(d.title, flagTexts(shown(s.title) ?? s.title.after))),
		h1("応募内容のサマリー"),
		para("BodyText", marked(d.summary, flagTexts(shown(s.summary) ?? s.summary.after))),
		...d.sections.flatMap((x, i) => [h1(`${i + 1}　${x.heading}`), ...x.paragraphs.map((p) => para("BodyText", marked(p.text, paragraphNotes(p))))]),
	];
	// コメントの数は、本文を組み立てた後に決まる
	const note = [
		blankCounts(d).total > 0 ? "黄色の【】の所は、内容を書き入れて、【】と色を消してください。" : "",
		comments.length > 0 ? "「要確認」のコメントは、内容を確かめてから削除してください。" : "",
		"このページは、提出する前に削除してください。",
	].join("");
	const last = [h1(CHECK_HEADING, "<w:pageBreakBefore/>"), para("CheckNote", run(note)), ...checks.map((t) => para("CheckItem", run(t)))];
	return {
		"[Content_Types].xml": TYPES,
		"_rels/.rels": ROOT_RELS,
		"docProps/core.xml": `${HEAD}<cp:coreProperties xmlns:cp="${PKG}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeXml(d.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${date}</dcterms:created></cp:coreProperties>`,
		"word/_rels/document.xml.rels": DOC_RELS,
		"word/document.xml": `${HEAD}<w:document ${W}><w:body>${[...body, ...last].join("")}${SECTION}</w:body></w:document>`,
		"word/styles.xml": STYLES,
		"word/numbering.xml": NUMBERING,
		"word/settings.xml": SETTINGS,
		"word/fontTable.xml": FONTS,
		"word/comments.xml": `${HEAD}<w:comments ${W}>${comments.join("")}</w:comments>`,
	};
}

export function buildDocx(input: WordInput): Uint8Array<ArrayBuffer> {
	const files = Object.fromEntries(Object.entries(wordParts(input)).map(([path, xml]) => [path, strToU8(xml)]));
	return new Uint8Array(zipSync(files, { mtime: input.now }));
}

// ---------- ファイル名 ----------

/** ファイル名に使えない字を _ にし、長すぎる名前を切る */
const forFile = (s: string, max: number): string =>
	[...s.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, "_").replace(/\s+/g, " ").trim()]
		.slice(0, max)
		.join("")
		.replace(/[. ]+$/, "");

/** 応募書類_制度名_団体名.docx (分からないものは省く) */
export const docxFileName = (program: string | null, org: string | null): string =>
	`${["応募書類", forFile(program ?? "", 60), forFile(org ?? "", 50)].filter((x) => x !== "").join("_")}.docx`;
