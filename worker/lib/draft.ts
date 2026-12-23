// 応募書類の下書き: モデルに出させる形と、数字・固有名・引用の照合、修正の当て方 (純粋関数)。
import { z } from "zod";
import { summarizeAnswers } from "../../src/shared/answers.ts";
import { LIMITS, QUOTE_FROM, SECTION_HEADINGS, SECTION_KEYS, type Draft, type DraftChange, type DraftRequest, type Paragraph, type SectionKey } from "../../src/shared/api.ts";
import { deadlineView } from "../../src/shared/catalog.ts";
import { gate, PAY_TEXT } from "../../src/shared/gate.ts";
import type { Program } from "../../src/shared/programs.ts";
import { norm } from "./text.ts";
import { rewordGiven } from "./wording.ts";

// ---------- モデルの出力の形 (null を使わない。各要素の最後は短い項目) ----------

const ParagraphOut = z.object({ text: z.string(), quotes: z.array(z.string()), names: z.array(z.string()), kind: z.enum(["fact", "plan", "blank"]) });

export const DraftOutputSchema = z.object({
	title: z.string(),
	summary: z.string(),
	sections: z.array(z.object({ paragraphs: z.array(ParagraphOut), key: z.enum(SECTION_KEYS) })),
	questions: z.array(z.object({ q: z.string(), why: z.string(), section: z.enum(SECTION_KEYS) })),
	notes: z.array(z.string()),
});
export type DraftOutput = z.infer<typeof DraftOutputSchema>;

export const ReviseOutputSchema = z.object({
	reply: z.string(),
	changes: z.array(z.object({ text: z.string(), quotes: z.array(z.string()), names: z.array(z.string()), kind: z.enum(["fact", "plan", "blank"]), section: z.enum(SECTION_KEYS), paragraph: z.number() })),
	title: z.string(),
	summary: z.string(),
	ask: z.string(),
});
export type ReviseOutput = z.infer<typeof ReviseOutputSchema>;

// ---------- 照合の元になる入力 ----------

type From = (typeof QUOTE_FROM)[number];

export interface Sources {
	/** 根拠の文を探す先 (入力の種類ごと) */
	texts: { from: From; text: string }[];
	/** 使ってよい数字 */
	numbers: Set<string>;
	/** 固有名の照合に使う (正規化した全文) */
	all: string;
	/** 前の下書きで確かめ済みの引用 (修正で引き続き使ってよい) */
	knownQuotes: { text: string; from: From }[];
}

/** 文の頭で話の順番を示す言い方 (3つ目は・第2に)。「3つ目の拠点」のように事実を数えるものは含めない */
const ORDER_AT_HEAD = /(^|[。！？\n])(\s*)(?:[1-9](?:つ|番)目(?=は|に(?!あた))|第[1-9]に)/g;

/** 本文の数字 (【】の中と、文の頭で話の順番を示すものは除く)。全角はそろえ、桁区切りのカンマを外し、先頭の 0 を落とす (04 → 4) */
export function numbersOf(text: string): string[] {
	const t = text
		.normalize("NFKC")
		.replace(/【[^】]*】/g, " ")
		.replace(ORDER_AT_HEAD, "$1$2")
		.replace(/(\d),(?=\d{3})/g, "$1");
	return [...t.matchAll(/\d+(?:\.\d+)?/g)].map((m) => {
		const s = m[0];
		const [int = "", frac] = s.split(".");
		const i = int.replace(/^0+(?=\d)/, "");
		return frac === undefined ? i : `${i}.${frac}`;
	});
}

/** 本文の【】の中の語 (要入力の箇所) */
export const blanksOf = (text: string): string[] => [...text.matchAll(/【([^】]{1,100})】/g)].map((m) => (m[1] ?? "").trim()).filter((s) => s !== "");

// ---------- プロンプトに載せる文 (照合の元にも同じ文を使う) ----------

/**
 * プロンプトの「団体」の節のうち、団体名と条件の行 (例: 条件: 特定非営利活動法人、岡山県、2025年4月設立、8人で活動)。
 * 照合の元 (profile) にも同じ文を使う。モデルは「、」でつないだ条件をまとめて引用するので、行の形をそろえないと引用が見つからない
 */
export function profileLines(req: Pick<DraftRequest, "orgName" | "answers">): string[] {
	return [`団体名: ${req.orgName?.trim() || "未入力"}`, `条件: ${summarizeAnswers(req.answers).join("、") || "未入力"}`];
}

/** プロンプトの「団体」の節 (団体名・条件・事業の内容・使いたい費用) */
export function profileText(req: DraftRequest): string {
	return [...profileLines(req), `事業の内容:\n${req.activities.trim() || "未入力"}`, `使いたい費用:\n${req.need.trim() || "未入力"}`].join("\n");
}

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
/** 今回の修正で反映する項目の種類 (before が付いた項目) */
function prepChange(x: NonNullable<DraftRequest["prep"]>[number]): "追加" | "変更" | "削除" | null {
	if (x.before === undefined) return null;
	return x.text.trim() === "" ? "削除" : x.before.trim() === "" ? "追加" : "変更";
}

/** プロンプトの「応募までに準備すること」の節の中身。無ければ空文字。照合の元に使うのは answer だけ (heading は AI が書いた見出し、previous はもう使わない内容) */
export function prepText(req: Pick<DraftRequest, "prep">): string {
	return (req.prep ?? [])
		.filter((x) => x.text.trim() !== "" || (x.before ?? "").trim() !== "")
		.map((x) => {
			const change = prepChange(x);
			const previous = x.before?.trim() ? `\n<previous>${x.before.trim()}</previous>` : "";
			return `<entry${change ? ` change="${change}"` : ""}>\n<heading>${oneLine(x.item)}</heading>\n<answer>${x.text.trim()}</answer>${previous}\n</entry>`;
		})
		.join("\n");
}

/** 今回の修正で反映する項目があるか */
export const reflectsPrep = (req: Pick<DraftRequest, "prep">): boolean => (req.prep ?? []).some((x) => prepChange(x) !== null);

/**
 * プロンプトの「制度」の節。照合の元 (program) にも同じ文を使う。
 * 支払いの時期と、応募の前に必要なこと (共同応募・英語の書類など) は、rank に渡すものと同じ (PAY_TEXT と gate の ready)
 */
export function programText(p: Program, todayIso: string, answers: DraftRequest["answers"]): string {
	const d = deadlineView(p, todayIso, false);
	const pay = PAY_TEXT[p.terms.pay];
	const ready = gate(answers, p.terms, p.closes, new Date(`${todayIso}T00:00:00Z`)).ready.filter((x) => x !== pay);
	return [
		`制度: ${p.name} (${p.org}、${p.kind})`,
		`概要: ${p.summary}`,
		`金額: ${p.amount}`,
		`支払い: ${pay}`,
		`締切: ${d.text}${d.estimated ? " (前回からの見込み)" : d.planned ? " (公式ページの予定)" : ""}`,
		p.onlyFor ? `対象の分野: ${p.onlyFor}` : "",
		ready.length > 0 ? `応募の前に必要なこと: ${ready.join("、")}` : "",
	]
		.filter((x) => x !== "")
		.join("\n");
}

/** 答えの元の値 (2025-04・8 など)。書類に元の形で書かれた数字も照合できるように、照合の元に足す */
const rawAnswers = (a: DraftRequest["answers"]): string[] => Object.values(a).filter((v) => v !== null && v !== undefined).map(String);

/**
 * 照合の元: 団体の情報・事業の内容・使いたい費用・準備することに書いた内容・資料・依頼の文・制度の情報。団体の情報と制度の情報は、プロンプトに載せた文と同じ形にする。
 * 修正のときは前の下書き (印の付いていない数字・固有名) も足す。準備することから消した・直した内容にだけある数字と、その内容の引用は足さない
 */
export function buildSources(req: DraftRequest, program: Program, todayIso: string): Sources {
	const texts: Sources["texts"] = [
		{ from: "profile", text: [...profileLines(req), ...rawAnswers(req.answers)].join("\n") },
		{ from: "activities", text: req.activities },
		{ from: "need", text: req.need },
		{ from: "prep", text: (req.prep ?? []).map((x) => x.text).join("\n") },
		{ from: "material", text: req.material ?? "" },
		{ from: "instruction", text: req.instruction ?? "" },
		{ from: "program", text: [programText(program, todayIso, req.answers), program.closesPart === null ? (program.closes ?? "") : ""].join("\n") },
	];
	const numbers = new Set(texts.flatMap((t) => numbersOf(t.text)));
	const gone = new Set((req.prep ?? []).flatMap((x) => numbersOf(x.before ?? "")).filter((n) => !numbers.has(n)));
	let all = norm(texts.map((t) => t.text).join("\n"));
	const knownQuotes: Sources["knownQuotes"] = [];
	const d = req.draft;
	if (d) {
		// 前の下書きの数字・固有名は、印の付いていないものだけ使ってよいとする (入力に無いまま残っている数字を通さないため)
		const flaggedNums = new Set([...d.headFlags.numbers, ...d.sections.flatMap((s) => s.paragraphs.flatMap((p) => p.flags.numbers))]);
		const flaggedNames = [...d.headFlags.names, ...d.sections.flatMap((s) => s.paragraphs.flatMap((p) => p.flags.names))].map(norm);
		const prior = [d.title, d.summary, ...d.sections.flatMap((s) => s.paragraphs.map((p) => p.text))];
		for (const n of prior.flatMap(numbersOf)) if (!flaggedNums.has(n) && !gone.has(n)) numbers.add(n);
		let priorText = norm(prior.join("\n"));
		for (const n of flaggedNames) if (n !== "") priorText = priorText.split(n).join("");
		all += priorText;
		for (const s of d.sections) for (const p of s.paragraphs) for (const q of p.quotes) if (q.from !== "prep" && !knownQuotes.some((k) => k.text === q.text)) knownQuotes.push(q);
	}
	return { texts, numbers, all, knownQuotes };
}

/** 引用がどの入力にあるか。無ければ null */
export function locate(quote: string, src: Sources): From | null {
	const q = norm(quote);
	if (q.length < 4) return null;
	const hit = src.texts.find((t) => norm(t.text).includes(q));
	if (hit) return hit.from;
	return src.knownQuotes.find((k) => norm(k.text) === q)?.from ?? null;
}

/** 段落を照合して、応答の段落にする */
export function checkParagraph(p: { text: string; quotes: readonly string[]; names: readonly string[]; kind: Paragraph["kind"] }, src: Sources): Paragraph {
	const text = p.text.trim().slice(0, LIMITS.paragraph);
	const quotes: Paragraph["quotes"] = [];
	const badQuotes: string[] = [];
	for (const raw of p.quotes.slice(0, LIMITS.quotes)) {
		const q = raw.trim().slice(0, 400);
		if (q === "" || quotes.some((x) => x.text === q)) continue;
		const from = locate(q, src);
		if (from) quotes.push({ text: q, from });
		else badQuotes.push(q);
	}
	const numbers = [...new Set(numbersOf(text).filter((n) => !src.numbers.has(n)))].slice(0, 50);
	const names = [...new Set(p.names.map((n) => n.trim()).filter((n) => n !== "" && !src.all.includes(norm(n))))].slice(0, 50);
	const blanks = blanksOf(text).slice(0, 30);
	const kind: Paragraph["kind"] = blanks.length > 0 ? "blank" : p.kind === "blank" ? (quotes.length > 0 ? "fact" : "plan") : p.kind;
	const unsourced = kind === "fact" && quotes.length === 0;
	const flags = { numbers, names, quotes: badQuotes, unsourced };
	return { text, kind, quotes, blanks, flags, flagged: numbers.length > 0 || names.length > 0 || badQuotes.length > 0 || unsourced };
}

/** 題・サマリーの照合 (数字と、そこに出てくる固有名のうち段落で名前に挙がったもの) */
function headFlags(title: string, summary: string, src: Sources, names: readonly string[]): Draft["headFlags"] {
	const text = `${title}\n${summary}`;
	const numbers = [...new Set(numbersOf(text).filter((n) => !src.numbers.has(n)))].slice(0, 50);
	const bad = [...new Set(names.filter((n) => norm(text).includes(norm(n)) && !src.all.includes(norm(n))))].slice(0, 50);
	return { numbers, names: bad };
}

const cut = (s: string, n: number): string => s.trim().slice(0, n);

/** 団体の担当者に向けた文 (質問・注記・修正の返事) の長さをそろえ、「渡された情報」を直す。応募書類の本文には使わない (本文の「渡した資料」は団体の活動の話のことがある) */
export const cutMessage = (s: string, n: number): string => cut(rewordGiven(s, "下書きに使った"), n);

/** 1 つの節を照合して応答の節にする。空の段落は落とし、段落が残らなければ要入力の段落 1 つにする */
export function buildSection(key: SectionKey, got: DraftOutput["sections"][number] | undefined, src: Sources): Draft["sections"][number] {
	const paragraphs = (got?.paragraphs ?? []).filter((p) => p.text.trim() !== "").slice(0, LIMITS.paragraphs).map((p) => checkParagraph(p, src));
	return { key, heading: SECTION_HEADINGS[key], paragraphs: paragraphs.length > 0 ? paragraphs : [checkParagraph({ text: `【${SECTION_HEADINGS[key]}】`, quotes: [], names: [], kind: "blank" }, src)] };
}

/** 題・サマリーの長さをそろえる */
export const cutTitle = (s: string): string => cut(s, LIMITS.title);
export const cutSummary = (s: string): string => cut(s, LIMITS.summary);

/** 新しく作った下書きの答えを照合して下書きにする。節は決まった 7 つを決まった順に並べ、同じ節が 2 度あれば最初のもの。無い節は要入力の段落 1 つにする */
export function buildDraft(out: DraftOutput, programId: string, src: Sources): Draft {
	const sections = SECTION_KEYS.map((key) => buildSection(key, out.sections.find((s) => s.key === key), src));
	const title = cutTitle(out.title);
	const summary = cutSummary(out.summary);
	const allNames = out.sections.flatMap((s) => s.paragraphs.flatMap((p) => p.names));
	return {
		programId,
		title,
		summary,
		headFlags: headFlags(title, summary, src, allNames),
		sections,
		questions: out.questions
			.filter((q) => q.q.trim() !== "")
			.slice(0, LIMITS.questions)
			.map((q) => ({ q: cutMessage(q.q, 300), why: cutMessage(q.why, 300), section: q.section })),
		notes: out.notes.map((n) => cutMessage(n, 300)).filter((n) => n !== "").slice(0, LIMITS.notes),
	};
}

/**
 * 修正の答えを前の下書きに当てる。変えるのは返ってきた段落だけで、ほかの段落と印はそのまま。
 * paragraph が節の段落の数と同じなら末尾に足す。番号が範囲の外の変更は捨てる。同じ段落への変更は後のものを使う
 */
export function applyChanges(prev: Draft, out: ReviseOutput, src: Sources): { draft: Draft; changes: DraftChange[]; ignored: number } {
	const sections = prev.sections.map((s) => ({ ...s, paragraphs: [...s.paragraphs] }));
	const changes: DraftChange[] = [];
	let ignored = 0;
	for (const c of out.changes) {
		const s = sections.find((x) => x.key === c.section);
		const i = c.paragraph;
		if (!s || !Number.isInteger(i) || i < 0 || i > s.paragraphs.length || c.text.trim() === "" || (i === s.paragraphs.length && s.paragraphs.length >= LIMITS.paragraphs)) {
			ignored++;
			continue;
		}
		const after = checkParagraph(c, src);
		const already = changes.findIndex((x) => x.section === c.section && x.paragraph === i);
		const before = already >= 0 ? (changes[already]?.before ?? null) : (prev.sections.find((x) => x.key === c.section)?.paragraphs[i]?.text ?? null);
		if (i === s.paragraphs.length) s.paragraphs.push(after);
		else s.paragraphs[i] = after;
		const change: DraftChange = { section: c.section, paragraph: i, before, after };
		if (already >= 0) changes[already] = change;
		else changes.push(change);
	}
	const title = out.title.trim() !== "" ? cut(out.title, LIMITS.title) : prev.title;
	const summary = out.summary.trim() !== "" ? cut(out.summary, LIMITS.summary) : prev.summary;
	const headChanged = title !== prev.title || summary !== prev.summary;
	const names = out.changes.flatMap((c) => c.names);
	return {
		draft: { ...prev, title, summary, headFlags: headChanged ? headFlags(title, summary, src, names) : prev.headFlags, sections },
		changes,
		ignored,
	};
}

/** モデルに渡す下書き ([節の key-段落の番号] 本文) */
export function draftForPrompt(d: Draft): string {
	return [
		`題: ${d.title}`,
		`サマリー: ${d.summary}`,
		...d.sections.map((s) => [`[${s.key}] ${s.heading}`, ...s.paragraphs.map((p, i) => `  [${s.key}-${i}] ${p.text}`), `  (この節の段落の数: ${s.paragraphs.length})`].join("\n")),
	].join("\n");
}

export const SECTION_GUIDE: Record<SectionKey, string> = {
	overview: "何の事業か。誰の、どの困りごとに、何をするかを最初の 2 文で",
	problem: "解決したい課題と、その大きさ・背景",
	approach: "この資金で行う取り組みの中身と、その進め方",
	team: "誰が何を担うか (人数・役割・協力する団体)",
	schedule: "いつ何をするか",
	budget: "資金を何に使うか (費目と金額)",
	outcome: "取り組みの後に何がどう変わるか、それをどう確かめるか",
};
