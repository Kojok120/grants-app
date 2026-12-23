// 団体の情報の画面 (/profile) の入力と表示を決める純粋関数
import { yearMonth } from "../shared/answers.ts";
import { LEGAL_FORMS, PREFECTURES, type ReadHpFields } from "../shared/api.ts";
import type { AnswerKey, Answers } from "../shared/gate.ts";
import { hpAnswer, type Profile } from "../shared/profile.ts";

/** 入力欄の並び。何も入力していないときの「判定に必要な制度」の多い順に、人数の 2 つを離して置く */
export const FIELD_ORDER: readonly AnswerKey[] = ["legal_form", "pref", "founded", "active_since", "can_advance_money", "members", "invested", "employees"];

export const COUNT_MAX = 1_000_000;

/**
 * 人数の入力を読む。空なら未入力 (null)、0 は 0。全角・桁区切り・「人」「名」は受け付ける。
 * 数として読めなければ ok: false
 */
export function parseCount(text: string): { ok: true; value: number | null } | { ok: false } {
	const s = text
		.normalize("NFKC")
		.replace(/[\s,]/g, "")
		.replace(/[人名]$/, "");
	if (s === "") return { ok: true, value: null };
	if (!/^\d{1,7}$/.test(s) || Number(s) > COUNT_MAX) return { ok: false };
	return { ok: true, value: Number(s) };
}

/** 選べる一番古い年 */
const FIRST_YEAR = 1900;

/** 年の選択肢 (新しい順)。今の値の年が範囲の外なら足す */
export function yearOptions(todayIso: string, current: string): string[] {
	const last = Number(todayIso.slice(0, 4));
	const years = Array.from({ length: last - FIRST_YEAR + 1 }, (_, i) => String(last - i));
	return current === "" || years.includes(current) ? years : [...years, current].sort((a, b) => Number(b) - Number(a));
}

/** 月の選択肢 (01〜12)。今年なら今月まで (未来の年月を選べない) */
export function monthOptions(year: string, todayIso: string): string[] {
	const last = year === todayIso.slice(0, 4) ? Number(todayIso.slice(5, 7)) : 12;
	return Array.from({ length: last }, (_, i) => String(i + 1).padStart(2, "0"));
}

/** 年と月の両方がそろえば YYYY-MM、どちらかが無いか未来なら null (未入力) */
export function composeYearMonth(year: string, month: string, todayIso: string): string | null {
	return year !== "" && monthOptions(year, todayIso).includes(month) ? `${year}-${month}` : null;
}

export function splitYearMonth(v: string | null | undefined): { year: string; month: string } {
	const m = /^(\d{4})-(\d{2})/.exec(v ?? "");
	return { year: m?.[1] ?? "", month: m?.[2] ?? "" };
}

const withCurrent = (options: readonly string[], v: string | null | undefined): readonly string[] => (v && !options.includes(v) ? [...options, v] : options);

/** 選択肢。読み取った値が一覧に無ければ足す */
export const legalFormOptions = (v: string | null | undefined): readonly string[] => withCurrent(LEGAL_FORMS, v);
export const prefOptions = (v: string | null | undefined): readonly string[] => withCurrent(PREFECTURES, v);

/** はい・いいえの項目の言い方 */
export const YES_NO: Record<"invested" | "can_advance_money", readonly [yes: string, no: string]> = {
	invested: ["あり", "なし"],
	can_advance_money: ["可能", "難しい"],
};

/** 項目の値を人が読む形に。未入力は null (0 と「なし」は値) */
export function answerText(k: AnswerKey, v: Answers[AnswerKey]): string | null {
	if (v === null || v === undefined || v === "") return null;
	if (typeof v === "boolean") return k === "invested" || k === "can_advance_money" ? YES_NO[k][v ? 0 : 1] : null;
	if (typeof v === "number") return `${v}人`;
	return k === "founded" || k === "active_since" ? yearMonth(v) : v;
}

/** ホームページから読み取った項目の、今の値の出どころ */
export type Origin =
	/** 読み取ったまま。unsure=記載から推測した値で、利用者がまだ確かめていない */
	| { state: "read"; quote: string; unsure: boolean }
	/** 利用者が直した。read=読み取った値 (人が読む形) */
	| { state: "edited"; read: string };

/** ホームページから読み取れなかった項目は null。読み取った値に戻せば、出どころも元に戻る */
export function originOf(k: AnswerKey, p: Pick<Profile, "answers" | "confirmed">, fields: ReadHpFields): Origin | null {
	const f = hpAnswer(fields, k);
	if (f === null) return null;
	if ((p.answers[k] ?? null) !== f.value) return { state: "edited", read: answerText(k, f.value) ?? "" };
	return { state: "read", quote: f.quote, unsure: f.inferred && !p.confirmed.includes(k) };
}

/** 所在地の表示。都道府県を直したら、読み取った市区町村は付けない */
export function placeText(p: Pick<Profile, "answers">, fields: ReadHpFields): string {
	const pref = p.answers.pref ?? "";
	return pref === (fields.pref?.value ?? "") ? `${pref}${fields.city?.value ?? ""}` : pref;
}

/** 直した所の下に出す文。直した項目の、読み取った名前・文を渡す。どれも無ければ null */
export function editedNote(read: { name?: string | false; text?: string | false }): string | null {
	const from = "ホームページから読み取った";
	// 直して内容を足したとき、読み取った内容は空
	const text = read.text === undefined || read.text === false ? null : read.text || "なし";
	// 名前と長い文を 1 行に続けると、どこまでが名前か分からないので、行を分ける (.pf-from が改行を出す)
	if (read.name && text !== null) return `修正済み\n${from}名前：${read.name}\n${from}内容：${text}`;
	if (read.name) return `修正済み（${from}名前：${read.name}）`;
	return text === null ? null : `修正済み（${from}文：${text}）`;
}
