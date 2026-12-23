// 制度ごとの日程と「先に知っておくこと」(src/data/ahead.json) の形。別のスクリプトが書き出す。手で直さない。
// programs.json の 3 倍ほどの大きさがあるので別のファイルにし、スケジュールの画面が後から読む (src/client/ahead.ts)。
// 要項の原文 (根拠の文) は入れない決まり。項目を strict にして、根拠の文の欄 (quote など) が混じれば読み込みで止める
import { z } from "zod";
import { PARTS, type Part } from "./programs.ts";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** 日程の種類 */
export const EVENT_TYPES = ["受付開始", "説明会", "締切", "提出期限", "結果", "発表", "面接", "最終審査", "表彰式", "契約", "入金", "事業期間", "報告", "その他"] as const;
/** 日程の根拠: 確定 / 予定 / 例年 / 前回の例 (締切の過ぎた回の日付) */
export const BASES = ["確定", "予定", "例年", "前回の例"] as const;
/** 時刻に添えて書かれていた時間帯 (ahead_check.py の TZ) */
export const TIME_ZONES = ["UTC", "AoE", "ET", "PT", "CT", "CET", "BST", "SGT", "HKT", "AET", "JST"] as const;

export type EventType = (typeof EVENT_TYPES)[number];
export type Basis = (typeof BASES)[number];
export type { Part };
export type TimeZoneCode = (typeof TIME_ZONES)[number];

const month = z.number().int().min(1).max(12);
const dom = z.number().int().min(1).max(31);
const year = z.number().int().min(2000).max(2100);

export const AheadEventSchema = z
	.object({
		/** 制度の中の番号 (e1, e2, …)。注意の event が指す */
		id: z.string(),
		type: z.enum(EVENT_TYPES),
		/** 画面に出す短い名前 (自分たちの言葉) */
		label: z.string(),
		basis: z.enum(BASES),
		/** 回の名前 (例 第4回、2026年度)。無ければ null */
		round: z.string().nullable(),
		/** 年。文書で確かめられなければ null (年が分からない日程) */
		y: year.nullable(),
		/** 月。相対の日程 (relative) は null */
		m: month.nullable(),
		d: dom.nullable(),
		part: z.enum(PARTS).nullable(),
		/** 「〜3月31日」のように終わりだけが書かれた日程 */
		until: z.boolean(),
		/** 期間の終わり */
		end: z.object({ y: year.nullable(), m: month, d: dom.nullable(), part: z.enum(PARTS).nullable() }).strict().nullable(),
		/** 時刻 (HH:MM)。要項の表記のまま (時間帯は tz) */
		time: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
		tz: z.enum(TIME_ZONES).nullable(),
		/** 月の帯に置く日 (日が無ければ 上旬=5・中旬=15・下旬=25・末=月末・月だけ=15)。年が分からない日程と相対の日程は null */
		approx: day.nullable(),
		/** 画面に出す日付 (例 1月18日、3月下旬、〜3月31日)。相対の日程はその書き方 (例 入金確認後1週間以内) */
		when: z.string(),
		/** 曜日 (年と日が分かるときだけ) */
		wd: z.enum(["月", "火", "水", "木", "金", "土", "日"]).nullable(),
		/** ほかの日程からの相対の書き方。日付が無い日程 */
		relative: z.string().nullable(),
		/** 確かめた文書の URL */
		source: z.string(),
	})
	.strict();

export const AheadNoteSchema = z
	.object({
		kind: z.string(),
		title: z.string(),
		note: z.string(),
		/** 大事さ (3 が一番大事)。書き出したデータの項目で、画面では使わない */
		weight: z.union([z.literal(1), z.literal(2), z.literal(3)]),
		/** 関わる日程の id。無ければ null */
		event: z.string().nullable(),
		basis: z.enum(BASES),
		round: z.string().nullable(),
		source: z.string(),
		/** この注意が関わる団体の種類。全員に関わるものは空 */
		kinds: z.array(z.enum(["company", "npo", "nonprofit", "voluntary", "individual"])),
	})
	.strict();

export const AheadSchema = z
	.object({
		/** ok = 日程か注意がある / none = 見つからない (理由は reason) */
		state: z.enum(["ok", "none"]),
		reason: z.string().nullable(),
		checkedOn: day.nullable(),
		events: z.array(AheadEventSchema),
		notes: z.array(AheadNoteSchema),
	})
	.strict();

export const AheadFileSchema = z
	.object({
		version: z.string(),
		license: z.string(),
		/** 制度の id → 日程と注意。まだ読んでいない制度は入っていない */
		programs: z.record(z.string(), AheadSchema),
	})
	.strict();

export type AheadEvent = z.infer<typeof AheadEventSchema>;
export type AheadNote = z.infer<typeof AheadNoteSchema>;
export type Ahead = z.infer<typeof AheadSchema>;
export type AheadFile = z.infer<typeof AheadFileSchema>;
