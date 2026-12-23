// 制度のデータ (src/data/programs.json) の形。別のスクリプトが書き出す。手で直さない
import { z } from "zod";

const CAN_APPLY = z.enum(["yes", "no", "with_partner", "unknown"]);

export const TermsSchema = z.object({
	company: CAN_APPLY,
	npo: CAN_APPLY,
	nonprofit: CAN_APPLY,
	voluntary: CAN_APPLY,
	individual: CAN_APPLY,
	limits: z.object({ npo: z.string(), nonprofit: z.string(), voluntary: z.string(), individual: z.string() }).partial().strict(),
	prefs: z.array(z.string()),
	base_ok_later: z.boolean(),
	max_age_years: z.number().int().nullable(),
	min_age_years: z.number().int().nullable(),
	min_track_years: z.number().int().nullable(),
	min_employees: z.number().int().nullable(),
	min_members: z.number().int().nullable(),
	needs_equity: z.boolean(),
	needs_partner: z.boolean(),
	english: z.boolean(),
	pay: z.enum(["prepaid", "postpaid", "postpaid_advance", "unknown", "none", "prize"]),
});

/** 日が書かれていない日付の時期 */
export const PARTS = ["上旬", "中旬", "下旬", "末", "頃"] as const;
export type Part = (typeof PARTS)[number];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** 過去の採択先・受賞者が載っている公式ページ。label は年度や回 (2026年度・第12回)。1 つのページにまとまっていれば null */
export const ResultPageSchema = z.object({ label: z.string().min(1).nullable(), url: z.string().url() }).strict();
export type ResultPage = z.infer<typeof ResultPageSchema>;

export const ProgramSchema = z.object({
	id: z.string(),
	name: z.string(),
	org: z.string(),
	kind: z.enum(["助成金", "補助金", "賞", "委託", "伴走支援", "クレジット", "その他"]),
	summary: z.string(),
	amount: z.string(),
	/** 受付開始。日が公表されていなければ、opensPart に時期 (1月下旬・7月頃) を入れ、日付はその時期の最後の日にする (過ぎるまでは始まったと言えないため) */
	opens: day.nullable(),
	opensPart: z.enum(PARTS).nullable(),
	/** 受付開始の根拠。意味は dateBasis と同じ */
	opensBasis: z.enum(["確定", "予定", "見込み"]).nullable(),
	/** 締切。日が公表されていないときは opens と同じ (最後の日が過ぎるまでは終わったと言えないため)。画面には closes を直に出さず、catalog.ts の deadlineView を使う */
	closes: day.nullable(),
	closesPart: z.enum(PARTS).nullable(),
	/** 締切の根拠: 確定 / 予定 (公式ページに次の回の予定として書かれている) / 見込み (前回から推定) / 未定 / 通年 */
	dateBasis: z.enum(["確定", "予定", "見込み", "未定", "通年"]),
	url: z.string().url(),
	/** 過去の採択先が載っている公式ページ。新しい順に 3 件まで。見つからなければ空 */
	resultPages: z.array(ResultPageSchema).max(3),
	onlyFor: z.string().nullable(),
	givesMoney: z.boolean(),
	terms: TermsSchema,
	check: z.object({
		/** checked=公式ページで確認 / partial=一部を確認 / unchecked=未確認 / none=公式ページに条件の記載なし */
		state: z.enum(["checked", "partial", "unchecked", "none"]),
		/** 公式ページで確認できていない条件の名前 */
		unchecked: z.array(z.string()),
		page: z.string(),
		on: day.nullable(),
		sources: z.array(z.string()),
	}),
});

export const ProgramsFileSchema = z.object({
	version: z.string(),
	license: z.string(),
	programs: z.array(ProgramSchema),
});

export type Program = z.infer<typeof ProgramSchema>;
