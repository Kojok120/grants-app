// 見本の団体 (架空の「よりみち食堂ネット」) の AI の結果 (src/data/sample.json) の形。
// scripts/make-sample.ts が本物のモデルで作って書き出し、画面 (src/client/sample.ts) は読み込むときにこの形を確かめる。
// API キーが無くても、見本の団体なら全部の画面を見られるようにするためのデータ
import { z } from "zod";
import {
	ACTIVITY_STAGES,
	DraftSchema,
	HP_FIELD_KEYS,
	ParagraphSchema,
	SECTION_KEYS,
	type DraftResponse,
	type RankResponse,
	type ReadHpResponse,
} from "./api.ts";
import { ProfileSchema } from "./profile.ts";

// ---------- 3 つの API の応答 (src/shared/api.ts の型と同じ形。下の型の検査で食い違いに気付く) ----------

const Meta = { model: z.string(), fallback: z.boolean() };
const SourceSchema = z.object({ quote: z.string(), url: z.string() }).strict();
const found = <T extends z.ZodType>(value: T) => z.object({ value, quote: z.string(), url: z.string(), inferred: z.boolean() }).strict().nullable();

export const ReadHpResponseSchema = z
	.object({
		fields: z
			.object({
				orgName: found(z.string()),
				legal_form: found(z.string()),
				pref: found(z.string()),
				city: found(z.string()),
				founded: found(z.string()),
				active_since: found(z.string()),
				employees: found(z.number()),
				members: found(z.number()),
				invested: found(z.boolean()),
			})
			.strict(),
		notes: z.array(z.object({ key: z.enum(HP_FIELD_KEYS), text: z.string() }).strict()),
		summary: z.object({ text: z.string(), sources: z.array(SourceSchema) }).strict().nullable(),
		need: z.object({ text: z.string(), sources: z.array(SourceSchema) }).strict().nullable(),
		activities: z.array(z.object({ name: z.string(), what: z.string(), stage: z.enum([...ACTIVITY_STAGES, ""]), target: z.boolean(), quote: z.string(), url: z.string() }).strict()),
		track: z.array(z.object({ text: z.string(), quote: z.string(), url: z.string() }).strict()),
		pages: z.array(z.object({ url: z.string(), title: z.string() }).strict()),
		dropped: z.array(z.object({ key: z.string(), reason: z.enum(["quote_not_found", "invalid_value", "value_not_in_quote"]) }).strict()),
		...Meta,
	})
	.strict();

export const RankResponseSchema = z
	.object({
		picks: z.array(
			z
				.object({
					id: z.string(),
					reasons: z.array(z.string()),
					lacking: z.array(z.string()),
					cases: z.array(
						z
							.object({
								org: z.string(),
								orgType: z.string().nullable(),
								year: z.number(),
								result: z.string(),
								what: z.string(),
								similarity: z.string(),
								url: z.string().nullable(),
							})
							.strict(),
					),
				})
				.strict(),
		),
		skips: z.array(z.object({ id: z.string(), reason: z.string() }).strict()),
		peers: z.array(
			z
				.object({
					org: z.string(),
					orgType: z.string().nullable(),
					what: z.string(),
					awards: z.array(
						z
							.object({
								programId: z.string(),
								year: z.number(),
								result: z.string(),
								amountYen: z.number().nullable(),
								url: z.string().nullable(),
							})
							.strict(),
					),
				})
				.strict(),
		),
		candidates: z.number().int().nonnegative(),
		...Meta,
	})
	.strict();

export const DraftResponseSchema = z
	.object({
		draft: DraftSchema,
		changes: z.array(z.object({ section: z.enum(SECTION_KEYS), paragraph: z.number().int().nonnegative(), before: z.string().nullable(), after: ParagraphSchema }).strict()).optional(),
		reply: z.string().optional(),
		ask: z.string().optional(),
		...Meta,
	})
	.strict();

// zod の形と api.ts の型が同じであることを型で確かめる (食い違えば typecheck が落ちる)
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type ShapeChecks = [
	Assert<Same<z.infer<typeof ReadHpResponseSchema>, ReadHpResponse>>,
	Assert<Same<z.infer<typeof RankResponseSchema>, RankResponse>>,
	Assert<Same<z.infer<typeof DraftResponseSchema>, DraftResponse>>,
];

// ---------- 見本のデータ ----------

/** 日本時間の日付 (YYYY-MM-DD) */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const SampleSchema = z
	.object({
		/** 作った日 (日本時間)。締切の過ぎた制度を外すため、応募の前に作り直す */
		createdAt: day,
		/** 架空のホームページの最初のページ (scripts/sample/hp-pages.json) */
		url: z.string(),
		/** /api/read-hp の応答 */
		readHp: ReadHpResponseSchema,
		/** read-hp の結果から作った団体の情報 (費用の立て替えは見本の仮定で「難しい」) */
		profile: ProfileSchema,
		/** /api/rank の応答 */
		rank: RankResponseSchema,
		/** おすすめの上位から順に、下書きを作った応答 (/api/draft の作成) */
		drafts: z.array(DraftResponseSchema).min(1),
		/** 1 件目の下書きを、依頼の文で 1 往復直した応答 (/api/draft の修正)。画面の「話しながら直す」の見本 */
		revision: z.object({ instruction: z.string().min(1), response: DraftResponseSchema }).strict(),
	})
	.strict()
	.refine((s) => s.drafts.every((d, i) => d.draft.programId === s.rank.picks[i]?.id), { message: "下書きはおすすめの上位から順に並べる", path: ["drafts"] })
	.refine((s) => s.revision.response.draft.programId === s.drafts[0]?.draft.programId, { message: "修正は 1 件目の下書きに当てる", path: ["revision"] });
export type Sample = z.infer<typeof SampleSchema>;
