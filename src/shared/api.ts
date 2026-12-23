// AI を使う API (/api/read-hp・/api/rank・/api/draft) の取り決め。画面とサーバーの両方が使う。
// 入力の検証 (サーバー) と応答の型 (画面) をここに置く。説明は docs/api.md
import { z } from "zod";
import type { CandidateFilter } from "./catalog.ts";

// ---------- 共通 ----------

/** エラーの応答 { error: コード }。HTTP の状態とコードの対応は docs/api.md */
export const API_ERRORS = [
	"bad_request",
	"invalid_url",
	"payload_too_large",
	"unsupported_media_type",
	"forbidden_origin",
	"method_not_allowed",
	"not_found",
	"program_not_found",
	"rate_limited",
	"daily_limit",
	"fetch_failed",
	"robots_disallowed",
	"no_text",
	"refused",
	"model_failed",
	"busy",
	"not_configured",
	"data_unavailable",
	"internal_error",
] as const;
export type ApiErrorCode = (typeof API_ERRORS)[number];
export interface ApiError {
	error: ApiErrorCode;
	/** bad_request のときの項目ごとの理由、invalid_url の理由など */
	detail?: string;
}

/** どのモデルが答えたか。fallback=最初のモデルが断り、別のモデルが答えた */
export interface ModelMeta {
	model: string;
	fallback: boolean;
}

/** 同じ IP から 1 日 (日本時間) に使える回数。Worker が数え、このサイトについての画面にも出す */
export const IP_LIMITS = { "read-hp": 5, rank: 10, draft: 20 } as const;
/** ホームページの読み取りで読むページの数の上限。Worker とこのサイトについての画面が使う */
export const HP_MAX_PAGES = 12;

/** 入力の文字数の上限 */
/** ホームページから読み取る事業と実績の、1 件ごとの上限。AI に渡すとき・画面で直すときも同じ長さにし、読み取った文が後の段で切れないようにする */
export const HP_ITEM_MAX = { workName: 60, workWhat: 160, track: 120 } as const;

export const LIMITS = {
	url: 2048,
	orgName: 200,
	activities: 5000,
	need: 2000,
	instruction: 2000,
	material: 30000,
	/** 「応募までに準備すること」への入力: 件数、項目の文、書いた内容 (と前の内容) */
	prep: 30,
	prepItem: 300,
	prepText: 1000,
	paragraph: 1500,
	title: 200,
	summary: 800,
	/** 1 つの節の段落の数 */
	paragraphs: 8,
	quotes: 8,
	questions: 12,
	notes: 8,
	/** 要求の本文の大きさ (バイト) */
	bodyBytes: 262_144,
} as const;

export const PREFECTURES = [
	"北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県",
	"茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県",
	"新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県", "静岡県", "愛知県",
	"三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県",
	"鳥取県", "島根県", "岡山県", "広島県", "山口県",
	"徳島県", "香川県", "愛媛県", "高知県",
	"福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県",
	"海外",
] as const;

/** ホームページの読み取りで返す法人の種類 (判定でどの種類として扱うかは gate.ts の applicantKey) */
export const LEGAL_FORMS = [
	"株式会社", "合同会社", "合名会社", "合資会社", "有限会社",
	"特定非営利活動法人", "一般社団法人", "公益社団法人", "一般財団法人", "公益財団法人",
	"社会福祉法人", "学校法人", "医療法人", "協同組合", "任意団体", "個人事業主", "その他",
] as const;

const yearMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "YYYY-MM");
const count = z.number().int().nonnegative().max(1_000_000);

/** 判定に使う団体の答え (src/shared/gate.ts の Answers)。未入力は null か省略 */
export const AnswersSchema = z
	.object({
		legal_form: z.string().max(40).nullable().optional(),
		pref: z.string().max(10).nullable().optional(),
		founded: yearMonth.nullable().optional(),
		active_since: yearMonth.nullable().optional(),
		employees: count.nullable().optional(),
		members: count.nullable().optional(),
		invested: z.boolean().nullable().optional(),
		can_advance_money: z.boolean().nullable().optional(),
	})
	.strict();

// ---------- /api/read-hp ----------

export const ReadHpRequestSchema = z.object({ url: z.string().trim().min(1).max(LIMITS.url) }).strict();
export type ReadHpRequest = z.infer<typeof ReadHpRequestSchema>;

/** ホームページから読み取る項目 */
export const HP_FIELD_KEYS = ["orgName", "legal_form", "pref", "city", "founded", "active_since", "employees", "members", "invested"] as const;
export type HpFieldKey = (typeof HP_FIELD_KEYS)[number];

/** 事業の今の段階 (書いていなければ空文字)。提供中・運営中・開催中などは実施中にそろえる */
export const ACTIVITY_STAGES = ["実施中", "実証中", "準備中", "休止中", "終了"] as const;
export type ActivityStage = (typeof ACTIVITY_STAGES)[number];

/** 根拠の文 (ページの原文の引用) と、その文があるページ */
export interface Source {
	quote: string;
	url: string;
}

/** 読み取った値。inferred=はっきり書いてはいないが、書いてあることから推測した */
export interface Found<T> extends Source {
	value: T;
	inferred: boolean;
}

export interface ReadHpFields {
	orgName: Found<string> | null;
	legal_form: Found<string> | null;
	pref: Found<string> | null;
	/** 市区町村 (画面の表示用。判定には使わない) */
	city: Found<string> | null;
	/** YYYY-MM */
	founded: Found<string> | null;
	/** YYYY-MM */
	active_since: Found<string> | null;
	employees: Found<number> | null;
	members: Found<number> | null;
	invested: Found<boolean> | null;
}

export interface ReadHpResponse extends ModelMeta {
	fields: ReadHpFields;
	/** 値を入れられなかった項目の注記 (例: 年だけ書いてあり月がない) */
	notes: { key: HpFieldKey; text: string }[];
	/** 事業の内容の要約 (団体の情報の「事業の内容」に入れる) */
	summary: { text: string; sources: Source[] } | null;
	/** 資金を使いたいことの推測 (団体の情報の「何の費用に使いたいか」の初期値) */
	need: { text: string; sources: Source[] } | null;
	/** 事業・活動の一覧。stage=今の段階 (ACTIVITY_STAGES か、書いていなければ空)。target=助成の対象に向く */
	activities: { name: string; what: string; stage: ActivityStage | ""; target: boolean; quote: string; url: string }[];
	/** 応募書類で実績として使えそうな事実。text の数字・年月はすべて quote にある (サーバーで照合した) */
	track: { text: string; quote: string; url: string }[];
	/** 読んだページ (最初が入力の URL のページ) */
	pages: { url: string; title: string }[];
	/** 捨てた値 (引用がページに無い・値の形が違う)。確認用 */
	dropped: { key: string; reason: "quote_not_found" | "invalid_value" | "value_not_in_quote" }[];
}

// ---------- /api/rank ----------

export const RankRequestSchema = z
	.object({
		answers: AnswersSchema,
		activities: z.string().max(LIMITS.activities),
		need: z.string().max(LIMITS.need),
	})
	.strict()
	.refine((x) => x.activities.trim().length + x.need.trim().length > 0, { message: "activities か need のどちらかが必要" });
export type RankRequest = z.infer<typeof RankRequestSchema>;

/** 類似の採択事例 (自分たちの言葉で書いた 1 行と、公式ページへのリンク)。src/client/screens/Detail.tsx の SimilarCase と同じ項目 */
export interface RankCase {
	org: string;
	/** 株式会社・NPO法人など。分からなければ null */
	orgType: string | null;
	year: number;
	/** 採択 / 受賞 / 最終候補 */
	result: string;
	/** その団体の事業を言い換えた 1 行 */
	what: string;
	/** この団体との類似点 */
	similarity: string;
	/** 結果を確かめられるページ */
	url: string | null;
}

export interface RankPick {
	/** 制度の id (programs.json) */
	id: string;
	/** この団体に向く理由 (1〜3 文。です・ます調、文末の「。」なし) */
	reasons: string[];
	/** 応募の前に用意が要りそうなもの (不足している情報。制度ごとに固有のもの) */
	lacking: string[];
	/** 類似の採択事例 (0〜2 件) */
	cases: RankCase[];
}

/** 類似する団体が採択された制度の 1 つ */
export interface RankPeerAward {
	/** 制度の id (programs.json にあるものだけ)。画面は programs.json と判定 (gate) で、この団体が応募できるかを出す */
	programId: string;
	year: number;
	/** 採択 / 受賞 / 最終候補 */
	result: string;
	/** 採択の額 (円)。分からなければ null */
	amountYen: number | null;
	/** 結果を確かめられる公式ページ (採択先のデータの出典)。無ければ null */
	url: string | null;
}

/** この団体と事業の近い採択先 (画面の「類似する団体が採択された制度」) */
export interface RankPeer {
	org: string;
	/** 株式会社・NPO法人など。分からなければ null */
	orgType: string | null;
	/** その団体の事業を自分たちの言葉で書いた 1 行 (採択先の元の文を写さない) */
	what: string;
	/** 採択された制度 (年の新しい順、多くて 6 件) */
	awards: RankPeerAward[];
}

/** 条件には合う (または未判定) が、今回は見送りをおすすめする制度 */
export interface RankSkip {
	/** 制度の id (候補にあり、picks に無いもの) */
	id: string;
	/** 見送りをおすすめする理由 (1 文。です・ます調、文末の「。」なし) */
	reason: string;
}

export interface RankResponse extends ModelMeta {
	/** 勧める順。多くて 8 件 */
	picks: RankPick[];
	/** 今回は見送りをおすすめする制度。多くて 6 件 */
	skips: RankSkip[];
	/** 事業の近い採択先。近い順に多くて 4 団体 */
	peers: RankPeer[];
	/** 候補にした制度の数 (条件に合う・未判定で、受付が終わっていないもの) */
	candidates: number;
}

// ---------- /api/draft ----------

/** 応募書類の節 (制度ごとの様式は持たないので、一般的な節で作る) */
export const SECTION_KEYS = ["overview", "problem", "approach", "team", "schedule", "budget", "outcome"] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export const SECTION_HEADINGS: Record<SectionKey, string> = {
	overview: "事業の概要",
	problem: "解決したい課題",
	approach: "取り組みの内容",
	team: "実施体制",
	schedule: "スケジュール",
	budget: "資金の使い道",
	outcome: "期待する成果",
};

/** 根拠の文がどの入力にあったか */
export const QUOTE_FROM = ["profile", "activities", "need", "prep", "material", "instruction", "program"] as const;

const QuoteSchema = z.object({ text: z.string().max(400), from: z.enum(QUOTE_FROM) }).strict();

/** 照合の結果。numbers=入力に無い数字 / names=入力に無い固有名 / quotes=入力に無い引用 / unsourced=事実の段落なのに根拠が無い */
const FlagsSchema = z
	.object({
		numbers: z.array(z.string().max(40)).max(50),
		names: z.array(z.string().max(100)).max(50),
		quotes: z.array(z.string().max(400)).max(LIMITS.quotes),
		unsourced: z.boolean(),
	})
	.strict();

export const ParagraphSchema = z
	.object({
		text: z.string().max(LIMITS.paragraph),
		/** fact=入力の事実にもとづく / plan=これからの計画や考え (AI による提案) / blank=【】の要入力を含む */
		kind: z.enum(["fact", "plan", "blank"]),
		quotes: z.array(QuoteSchema).max(LIMITS.quotes),
		/** 本文の【】の中の語 (要入力の箇所) */
		blanks: z.array(z.string().max(100)).max(30),
		flags: FlagsSchema,
		/** flags に 1 つでも当てはまる (画面で印を付ける) */
		flagged: z.boolean(),
	})
	.strict();
export type Paragraph = z.infer<typeof ParagraphSchema>;

export const SectionSchema = z
	.object({
		key: z.enum(SECTION_KEYS),
		heading: z.string().max(40),
		paragraphs: z.array(ParagraphSchema).max(LIMITS.paragraphs),
	})
	.strict();

export const DraftSchema = z
	.object({
		programId: z.string().max(100),
		title: z.string().max(LIMITS.title),
		summary: z.string().max(LIMITS.summary),
		/** 題とサマリーの照合の結果 */
		headFlags: z.object({ numbers: z.array(z.string().max(40)).max(50), names: z.array(z.string().max(100)).max(50) }).strict(),
		sections: z.array(SectionSchema).length(SECTION_KEYS.length),
		/** 要入力を埋めるために本人へ聞くこと */
		questions: z
			.array(z.object({ q: z.string().max(300), why: z.string().max(300), section: z.enum(SECTION_KEYS) }).strict())
			.max(LIMITS.questions),
		/** 下書きで迷ったところ、入力どうしの食い違い */
		notes: z.array(z.string().max(300)).max(LIMITS.notes),
	})
	.strict();
export type Draft = z.infer<typeof DraftSchema>;

export const DraftRequestSchema = z
	.object({
		programId: z.string().min(1).max(100),
		orgName: z.string().max(LIMITS.orgName).nullable().optional(),
		answers: AnswersSchema,
		activities: z.string().max(LIMITS.activities),
		need: z.string().max(LIMITS.need),
		/** 前の下書き。あれば修正、なければ新しく作る */
		draft: DraftSchema.optional(),
		/** 直してほしいこと (修正のときは必須) */
		instruction: z.string().max(LIMITS.instruction).optional(),
		/** 貼り付けた資料の文字 */
		material: z.string().max(LIMITS.material).optional(),
		/** 「応募までに準備すること」への入力。item は AI が書いた見出しで、事実ではない (照合の元に入れない) */
		prep: z
			.array(
				z
					.object({
						item: z.string().max(LIMITS.prepItem),
						/** 書いた内容。消した項目は空 */
						text: z.string().max(LIMITS.prepText),
						/** 今回の修正で反映する項目にだけ付ける。前に下書きに反映した内容 (足した項目は空) */
						before: z.string().max(LIMITS.prepText).optional(),
					})
					.strict(),
			)
			.max(LIMITS.prep)
			.optional(),
	})
	.strict()
	.refine((x) => !x.draft || (x.instruction ?? "").trim().length > 0, { message: "修正には instruction が必要", path: ["instruction"] })
	.refine((x) => !x.draft || x.draft.programId === x.programId, { message: "draft.programId が programId と違う", path: ["draft"] });
export type DraftRequest = z.infer<typeof DraftRequestSchema>;

/** 修正で変わった段落。before=変更前の文 (段落を足したときは null) */
export interface DraftChange {
	section: SectionKey;
	paragraph: number;
	before: string | null;
	after: Paragraph;
}

export interface DraftResponse extends ModelMeta {
	draft: Draft;
	/** 修正のときだけ: 変えた段落、何をどう直したか、次に聞くこと */
	changes?: DraftChange[];
	reply?: string;
	ask?: string;
}

// ---------- 進み具合 (NDJSON) ----------
// 要求に `Accept: application/x-ndjson` があれば、応答を 1 行 1 JSON で流す (説明は docs/api.md の「進み具合 (NDJSON)」)。
// progress を何度か → 最後に result か error を 1 つ

/** 流す応答の Content-Type */
export const NDJSON_TYPE = "application/x-ndjson";

/** 段階の名前 */
export const PROGRESS_STAGES = ["fetch", "candidates", "thinking", "writing", "verify"] as const;
export type ProgressStage = (typeof PROGRESS_STAGES)[number];

/**
 * サーバーで実際に進んだこと (経過時間からの推測ではない)。
 * - fetch (read-hp): ホームページを取りに行く。done=取りに行き終えたページ (読めなかったページを含む)、total=取りに行くページの数 (最初のページを読むまでは null、最大 12)
 * - candidates (rank): 候補を絞った。done=候補にした制度の数、total=制度の総数
 * - thinking: モデルが考えている (中身は流さない)
 * - writing: モデルが書いている。done=書き終えた項目の数、total=全体の数 (数えられないときは null)。section=draft の作成で今書いている節 (題・サマリー・質問を書いているあいだは null)
 * - verify: モデルの答えを照合している
 */
export type Progress =
	| { stage: "fetch"; done: number; total: number | null }
	| { stage: "candidates"; done: number; total: number }
	| { stage: "thinking" }
	| { stage: "writing"; done: number; total: number | null; section?: SectionKey | null }
	| { stage: "verify" };

// ---------- 途中の中身 (progress の行の content) ----------
// どの行も、それまでの中身をまとめて持つ (差分ではなく積み上げ)。画面は行ごとに中身を置き換える。
// provisional はモデルが書き終えた分で、照合の前の暫定のもの (確認前)。最後の result が正。
// 要素 1 つで判断できる照合は流す前にかけてあるので、ここに出たものは result でも残る (全体を見る照合で外れるものは除く。docs/api.md)。
// モデルが答え直すとき (fallback) は provisional が空に戻る

/** read-hp の途中の中身 */
export interface ReadHpPreview {
	/** 読み終えたページ (確定。最初が入力の URL のページ)。ページを読み終えた後は結果の pages と同じ */
	pages: { url: string; title: string }[];
	/** モデルが書き終えた分 (暫定。引用がページにあるか・値の形・値が引用と合うかは照合済み) */
	provisional: {
		/** 書き終えた項目だけ (無い項目はまだ書いていない。null は読み取れなかった) */
		fields: Partial<ReadHpFields>;
		activities: ReadHpResponse["activities"];
		track: ReadHpResponse["track"];
	};
}

/** rank で勧める制度の途中の中身 (理由だけ。不足している情報と類似の採択事例は結果で出す) */
export interface RankPickPreview {
	id: string;
	reasons: string[];
}

/** rank の途中の中身 */
export interface RankPreview {
	/** 候補の絞り込みの内訳 (確定。サーバーの判定)。candidates の段階から付く */
	filter: CandidateFilter;
	/** モデルが書き終えた分 (暫定。id・文・採択先の元の文の写しは照合済み) */
	provisional: {
		picks: RankPickPreview[];
		skips: RankSkip[];
		peers: RankPeer[];
	};
}

/** draft の作成の途中の中身 (修正のときは中身を流さない) */
export interface DraftPreview {
	/** モデルが書き終えた分 (暫定) */
	provisional: {
		/** 題とサマリー (まだ書いていなければ null。題とサマリーの印 headFlags は結果で付く) */
		title: string | null;
		summary: string | null;
		/** 書き終えた節 (決まった順。段落の印 flags は照合済みで、結果と同じ) */
		sections: Draft["sections"];
	};
}

/** 進み具合の行の中身つき。content は API ごとの途中の中身 (ReadHpPreview・RankPreview・DraftPreview) */
export type ProgressLine<C = unknown> = Progress & { content?: C };

export type ProgressEvent = { type: "progress" } & ProgressLine;
/** 成功。body は今までの JSON の応答と同じ */
export interface ResultEvent<T> {
	type: "result";
	body: T;
}
/** 流し始めた後の失敗。error と detail は ApiError と同じ */
export interface ErrorEvent extends ApiError {
	type: "error";
}
export type StreamEvent<T> = ProgressEvent | ResultEvent<T> | ErrorEvent;

const countSchema = z.number().int().nonnegative();
/** 中身の形は API ごとに画面で確かめる (src/client/api.ts) */
const content = z.unknown().optional();
export const ProgressEventSchema = z.discriminatedUnion("stage", [
	z.object({ type: z.literal("progress"), stage: z.literal("fetch"), done: countSchema, total: countSchema.nullable(), content }),
	z.object({ type: z.literal("progress"), stage: z.literal("candidates"), done: countSchema, total: countSchema, content }),
	z.object({ type: z.literal("progress"), stage: z.literal("thinking"), content }),
	z.object({ type: z.literal("progress"), stage: z.literal("writing"), done: countSchema, total: countSchema.nullable(), section: z.enum(SECTION_KEYS).nullable().optional(), content }),
	z.object({ type: z.literal("progress"), stage: z.literal("verify"), content }),
]);
export const ErrorEventSchema = z.object({ type: z.literal("error"), error: z.enum(API_ERRORS), detail: z.string().optional() });
/** 結果の行 (body の中身は API ごとに画面で確かめる) */
export const ResultEventSchema = z.object({ type: z.literal("result"), body: z.unknown() });
