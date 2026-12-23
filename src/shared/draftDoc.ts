// 応募書類の下書きをブラウザに置く形と、修正の往復・元に戻す・要入力の数え方の純粋関数。
// 置き場所は src/client/drafts.ts (localStorage)。画面に出す文・API に送る下書き・書き出す文書は、どれも currentDraft から作る。
// 段落は「修正後 (after)」と「直前の版 (edit.before)」を持ち、元に戻すと undone が立つ。段落は消さないので、並びの番号 (blockId) は変わらない
import { z } from "zod";
import { DraftSchema, ParagraphSchema, SECTION_KEYS, type Draft, type DraftResponse, type Paragraph, type QUOTE_FROM, type SectionKey } from "./api.ts";
import type { AnswerKey, Verdict } from "./gate.ts";
import { PrepEntrySchema } from "./prep.ts";

// ---------- 要入力の箇所 (【】) ----------

export interface TextPart {
	/** 要入力の語 (【】の中)。text に【】は含まない */
	blank: boolean;
	text: string;
}

/** 本文を、ふつうの文と要入力の語に分ける。黄色で示す所と数は、どちらもここから出す */
export function textParts(text: string): TextPart[] {
	return text.split(/(【[^】]*[^】\s][^】]*】)/).flatMap((s, i): TextPart[] => (s === "" ? [] : i % 2 === 1 ? [{ blank: true, text: s.slice(1, -1).trim() }] : [{ blank: false, text: s }]));
}

export const countBlanks = (text: string): number => textParts(text).filter((p) => p.blank).length;

export interface BlankCounts {
	total: number;
	/** 題とサマリー */
	head: number;
	sections: Record<SectionKey, number>;
}

export function blankCounts(d: Pick<Draft, "title" | "summary" | "sections">): BlankCounts {
	const of = (k: SectionKey) => d.sections.filter((s) => s.key === k).flatMap((s) => s.paragraphs).reduce((n, p) => n + countBlanks(p.text), 0);
	const sections: Record<SectionKey, number> = { overview: of("overview"), problem: of("problem"), approach: of("approach"), team: of("team"), schedule: of("schedule"), budget: of("budget"), outcome: of("outcome") };
	const head = countBlanks(d.title) + countBlanks(d.summary);
	return { total: head + SECTION_KEYS.reduce((n, k) => n + sections[k], 0), head, sections };
}

// ---------- 置く形 ----------

const versioned = <T extends z.ZodType>(value: T) =>
	z
		.object({
			/** 一番新しい修正の後 (直していなければ、作ったときのまま) */
			after: value,
			/** 直した段落だけにある。before=直前の版 (足した段落は null)、undone=元に戻している */
			edit: z.object({ before: value.nullable(), undone: z.boolean() }).strict().nullable(),
		})
		.strict();

const HeadTextSchema = z.object({ text: z.string(), numbers: z.array(z.string()), names: z.array(z.string()) }).strict();
/** 題・サマリーと、その中の、入力に見つからない数字・名前 */
export type HeadText = z.infer<typeof HeadTextSchema>;

export const StoredDraftSchema = z
	.object({
		/** 作ったときの団体の情報 (draftInputKey) */
		input: z.string(),
		/** AI が最後に答えた時刻 (作成か修正。ISO 8601)。元に戻しても変わらない */
		answeredAt: z.string(),
		programId: z.string(),
		title: versioned(HeadTextSchema),
		summary: versioned(HeadTextSchema),
		sections: z.array(z.object({ key: z.enum(SECTION_KEYS), heading: z.string(), blocks: z.array(versioned(ParagraphSchema)) }).strict()).length(SECTION_KEYS.length),
		questions: DraftSchema.shape.questions,
		notes: DraftSchema.shape.notes,
		/** 作ったときの要入力の数 (最初の返事に出す) */
		createdBlanks: z.number().int().nonnegative(),
		/** 修正の依頼と返事 (古い順) */
		turns: z.array(
			z
				.object({
					instruction: z.string(),
					reply: z.string(),
					/** 次に聞くとよいこと (無ければ空) */
					ask: z.string(),
					/** この依頼で変わった所の id (title・summary・blockId) */
					changed: z.array(z.string()),
					/** 添付した資料の名前 (添付したときだけ。中身は保存しない)。前に置いた下書きには無い */
					files: z.array(z.string()).optional(),
				})
				.strict(),
		),
		/** どの団体の下書きか (orgKey)。前に置いた下書きには無い。見分けるのは prep.ts の isDraftOf */
		org: z.string().optional(),
		/** 反映済みの「応募までに準備すること」への入力 (writtenPrep)。前に置いた下書きには無い */
		prep: z.array(PrepEntrySchema).optional(),
	})
	.strict();
export type StoredDraft = z.infer<typeof StoredDraftSchema>;
export type DraftTurn = StoredDraft["turns"][number];

export interface Versioned<T> {
	after: T;
	edit: { before: T | null; undone: boolean } | null;
}

/** 段落の id。i は節の中の並び (元に戻して消えている段落も数える) */
export const blockId = (key: SectionKey, i: number): string => `${key}-${i}`;

/** いま書類に入っている版。足した段落を元に戻していれば null */
export const shown = <T>(v: Versioned<T>): T | null => (v.edit?.undone ? v.edit.before : v.after);

// ---------- 作る・直す・元に戻す ----------

/** 題とサマリーの印を、それぞれの文に出てくるものに分ける。どちらにも見つからないものは両方に付けて、印をなくさない */
function splitHead(d: Pick<Draft, "title" | "summary" | "headFlags">): { title: HeadText; summary: HeadText } {
	const plain = (s: string) => s.normalize("NFKC").replace(/(\d),(?=\d{3})/g, "$1").replace(/\s+/g, "");
	const [t, s] = [plain(d.title), plain(d.summary)];
	const pick = (xs: readonly string[], mine: string, other: string) => xs.filter((x) => mine.includes(plain(x)) || !other.includes(plain(x)));
	const { numbers, names } = d.headFlags;
	return {
		title: { text: d.title, numbers: pick(numbers, t, s), names: pick(names, t, s) },
		summary: { text: d.summary, numbers: pick(numbers, s, t), names: pick(names, s, t) },
	};
}

const fresh = <T>(after: T): Versioned<T> => ({ after, edit: null });

/** 作った下書きを、置く形にする。input は draftInputKey */
export function storeDraft(draft: Draft, input: string, answeredAt: string): StoredDraft {
	const head = splitHead(draft);
	return {
		input,
		answeredAt,
		programId: draft.programId,
		title: fresh(head.title),
		summary: fresh(head.summary),
		sections: draft.sections.map((s) => ({ key: s.key, heading: s.heading, blocks: s.paragraphs.map(fresh) })),
		questions: draft.questions,
		notes: draft.notes,
		createdBlanks: blankCounts(draft).total,
		turns: [],
	};
}

const headText = (v: Versioned<HeadText>): HeadText => shown(v) ?? v.after;

/** いま画面に出ている下書き (元に戻した所は前の文)。次の修正に送るのも、書き出すのもこれ */
export function currentDraft(s: StoredDraft): Draft {
	const [t, m] = [headText(s.title), headText(s.summary)];
	const both = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])];
	return {
		programId: s.programId,
		title: t.text,
		summary: m.text,
		headFlags: { numbers: both(t.numbers, m.numbers), names: both(t.names, m.names) },
		sections: s.sections.map((x) => ({ key: x.key, heading: x.heading, paragraphs: x.blocks.map(shown).filter((p) => p !== null) })),
		questions: s.questions,
		notes: s.notes,
	};
}

/** 送った版 (いまの版) を next に替える。文が同じなら、出典と印だけを入れ替えて、直した印は付けない */
function replace<T extends { text: string }>(v: Versioned<T>, next: T): { v: Versioned<T>; changed: boolean } {
	const now = shown(v);
	if (now === null || now.text !== next.text) return { v: { after: next, edit: { before: now, undone: false } }, changed: true };
	return { v: v.edit?.undone ? { ...v, edit: { ...v.edit, before: next } } : { ...v, after: next }, changed: false };
}

/**
 * 修正の結果を当てる。s は送ったときの下書き (API には currentDraft(s) を送っている)。
 * 返ってきた下書きの全体と送った版を段落ごとに比べ、文が変わった所に、直前の版 (出典と印つき) を覚える。
 * 前の修正から続けて直した段落は、直前の版だけを覚える。触られなかった段落は、元に戻せるまま残る。
 * files は、依頼と一緒に送った資料の名前
 */
export function applyRevision(s: StoredDraft, instruction: string, res: Pick<DraftResponse, "draft" | "reply" | "ask">, answeredAt: string, files: readonly string[] = []): StoredDraft {
	const changed: string[] = [];
	const swap = <T extends { text: string }>(id: string, v: Versioned<T>, next: T): Versioned<T> => {
		const r = replace(v, next);
		if (r.changed) changed.push(id);
		return r.v;
	};
	const head = splitHead(res.draft);
	const title = swap("title", s.title, head.title);
	const summary = swap("summary", s.summary, head.summary);
	const sections = s.sections.map((sec) => {
		const got: Paragraph[] = [...(res.draft.sections.find((x) => x.key === sec.key)?.paragraphs ?? [])];
		const blocks = sec.blocks.map((b, i): Versioned<Paragraph> => {
			// 取り消した追加の段落は送っていない。返ってきた段落の番号には数えない
			const next = shown(b) === null ? undefined : got.shift();
			return next === undefined ? b : swap(blockId(sec.key, i), b, next);
		});
		for (const p of got) {
			changed.push(blockId(sec.key, blocks.length));
			blocks.push({ after: p, edit: { before: null, undone: false } });
		}
		return { ...sec, blocks };
	});
	return { ...s, answeredAt, title, summary, sections, turns: [...s.turns, { instruction, reply: res.reply ?? "", ask: res.ask ?? "", changed, ...(files.length > 0 && { files: [...files] }) }] };
}

const setUndone = <T>(v: Versioned<T>, undone: boolean): Versioned<T> => (v.edit === null ? v : { ...v, edit: { ...v.edit, undone } });

/** 直した所を元に戻す (undone=true)・修正後の文にする (false)。id は title・summary・blockId。直していない所なら何も変わらない */
export function undoChange(s: StoredDraft, id: string, undone: boolean): StoredDraft {
	if (id === "title") return { ...s, title: setUndone(s.title, undone) };
	if (id === "summary") return { ...s, summary: setUndone(s.summary, undone) };
	return { ...s, sections: s.sections.map((sec) => ({ ...sec, blocks: sec.blocks.map((b, i) => (blockId(sec.key, i) === id ? setUndone(b, undone) : b)) })) };
}

/** 1 回の修正で変わった所を、題・サマリー・節ごとに 1 つにまとめる (「修正箇所を表示」の行き先)。id はその中の最初の所 */
export function changedPlaces(s: Pick<StoredDraft, "sections">, turn: Pick<DraftTurn, "changed">): { id: string; label: string }[] {
	const out: { id: string; label: string }[] = [];
	if (turn.changed.includes("title")) out.push({ id: "title", label: "タイトル" });
	if (turn.changed.includes("summary")) out.push({ id: "summary", label: "サマリー" });
	for (const sec of s.sections) {
		const i = sec.blocks.findIndex((_, j) => turn.changed.includes(blockId(sec.key, j)));
		if (i >= 0) out.push({ id: blockId(sec.key, i), label: sec.heading });
	}
	return out;
}

// ---------- 段落の下と、最後に出すもの ----------

type From = (typeof QUOTE_FROM)[number];
export const FROM_LABELS: Record<From, string> = {
	profile: "団体の情報",
	activities: "事業の内容と実績",
	need: "使いたい費用",
	prep: "応募までに準備すること",
	material: "資料",
	instruction: "修正の依頼",
	program: "制度の情報",
};

/** 出典を、どの入力にあったかでまとめる (出てきた順) */
export function sourcesOf(quotes: Paragraph["quotes"]): { label: string; quotes: string[] }[] {
	return [...new Set(quotes.map((q) => q.from))].map((from) => ({ label: FROM_LABELS[from], quotes: quotes.filter((q) => q.from === from).map((q) => q.text) }));
}

/** 照合で見つからなかったものを、何が見つからないかを挙げた文にする。問題が無ければ空 */
export function flagTexts(f: Pick<Paragraph["flags"], "numbers" | "names"> & Partial<Pick<Paragraph["flags"], "quotes" | "unsourced">>): string[] {
	const quoted = (xs: readonly string[]) => xs.map((x) => `「${x}」`).join("");
	const kinds = [f.numbers.length > 0 && `数字${quoted(f.numbers)}`, f.names.length > 0 && `名前${quoted(f.names)}`].filter((x) => x !== false);
	const out: string[] = [];
	if (kinds.length > 0) out.push(`${kinds.join("と、")}は、入力された情報に見つかりません。正しいかご確認ください。`);
	if (f.quotes && f.quotes.length > 0) out.push(`AIが根拠に挙げた文${quoted(f.quotes)}は、入力された情報に見つかりません。この段落の内容が正しいかご確認ください。`);
	if (f.unsourced) out.push("この段落の根拠になる文が、入力された情報に見つかりません。事実かどうかご確認ください。");
	return out;
}

/** 「要確認」の印が付いた所があるか */
export const hasFlags = (d: Pick<Draft, "headFlags" | "sections">): boolean => [d.headFlags, ...d.sections.flatMap((s) => s.paragraphs.map((p) => p.flags))].some((f) => flagTexts(f).length > 0);

const QUESTIONS_SHOWN = 3;
/** 最初の返事に出す質問 (大事な順に 3 つまで) */
export const firstQuestions = (s: Pick<StoredDraft, "questions">): string[] => s.questions.slice(0, QUESTIONS_SHOWN).map((q) => q.q);

/** これからの計画や考えの段落 (kind が plan) に添える注記。画面と Word のコメントの両方で使う */
export const PLAN_NOTE = "AIによる提案です。事業の方針に沿っているかご確認ください。";

/** 段落に添える注記の全部: 照合で見つからなかったものと、AI による提案であること */
export const paragraphNotes = (p: Pick<Paragraph, "kind" | "flags">): string[] => [...flagTexts(p.flags), ...(p.kind === "plan" ? [PLAN_NOTE] : [])];

export interface CheckItem {
	text: string;
	/** 未入力の項目 (要入力の印を付ける) */
	ask?: AnswerKey;
}

/** 生成AIを使ってよいかは要項に書かれているとは限らず、このサイトでは確かめていない */
const AI_CHECK = "生成AIの利用が認められているかを、募集要項で確認してください。";

/** 提出前の確認事項: 下書きの注記、用意や確認が要ること、未入力で応募できるか決まらない条件、生成AIの利用 */
export function checklist(notes: readonly string[], v: Pick<Verdict, "ready" | "ask">): CheckItem[] {
	return [...notes.map((text) => ({ text })), ...v.ready.map((text) => ({ text })), ...v.ask.map((m) => ({ text: `「${m.rule}」という条件に合うか、まだ分かりません。`, ask: m.key })), { text: AI_CHECK }];
}
