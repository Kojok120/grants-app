// 団体の情報 (判定の入力 Answers) を人が読む形にする純粋関数
import type { AnswerKey, Answers, Verdict } from "./gate.ts";

/** 画面に出す順 */
export const ANSWER_KEYS: readonly AnswerKey[] = ["legal_form", "pref", "founded", "active_since", "members", "employees", "invested", "can_advance_money"];

/** 要入力のときに出す項目の名前 */
export const ANSWER_LABELS: Record<AnswerKey, string> = {
	legal_form: "団体の種類",
	pref: "所在地",
	founded: "設立年月",
	active_since: "活動を始めた時期",
	members: "活動人数",
	employees: "従業員数",
	invested: "投資家からの出資",
	can_advance_money: "費用の立て替え",
};

const blank = (v: string | number | boolean | null | undefined): boolean => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** どの項目も入力されていない */
export const isBlankAnswers = (a: Answers): boolean => ANSWER_KEYS.every((k) => blank(a[k]));

/** YYYY-MM を「2023年7月」に。形が違えば null */
export function yearMonth(s: string): string | null {
	const m = /^(\d{4})-(\d{2})/.exec(s);
	return m ? `${Number(m[1])}年${Number(m[2])}月` : null;
}

/** 今の条件の要約 (例: 合同会社、熊本県、2023年7月設立、2人で活動、従業員0人、出資なし、費用の立て替えは難しい)。未入力の項目は入れない */
export function summarizeAnswers(a: Answers): string[] {
	const out: string[] = [];
	const lf = a.legal_form?.trim();
	if (lf) out.push(lf);
	const pref = a.pref?.trim();
	if (pref) out.push(pref);
	const founded = a.founded ? yearMonth(a.founded) : null;
	if (founded) out.push(`${founded}設立`);
	const since = a.active_since ? yearMonth(a.active_since) : null;
	if (since) out.push(`${since}から活動`);
	if (a.members !== null && a.members !== undefined) out.push(`${a.members}人で活動`);
	if (a.employees !== null && a.employees !== undefined) out.push(`従業員${a.employees}人`);
	if (a.invested !== null && a.invested !== undefined) out.push(a.invested ? "出資あり" : "出資なし");
	if (a.can_advance_money !== null && a.can_advance_money !== undefined) out.push(a.can_advance_money ? "費用の立て替えは可能" : "費用の立て替えは難しい");
	return out;
}

/** 判定が決まらない理由になっている項目 (入力すれば未判定が減る項目)。ANSWER_KEYS の順で重複なし */
export function askedKeys(verdicts: readonly Verdict[]): AnswerKey[] {
	const asked = new Set(verdicts.flatMap((v) => v.ask.map((m) => m.key)));
	return ANSWER_KEYS.filter((k) => asked.has(k));
}

/** 名前を並べる: 「A」「AとB」「A、B、C」 */
export const listed = (names: readonly string[]): string => names.join(names.length === 2 ? "と" : "、");
