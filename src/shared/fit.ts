// 応募できない・立て替えが必要・受付が終わった制度で、画面に出す文と、下書きを新しく作れるかを決める純粋関数。
// 制度の詳細・おすすめ・下書きの画面が使う。下書きは、対象外 (excluded) の制度だけ新しく作れない (作ってあるものは開ける)
import { listed } from "./answers.ts";
import { status, type AnswerKey, type Verdict } from "./gate.ts";

/** 条件の名前 (「◯◯の条件に合わない」) と、団体の情報で直す項目の名前 (「登録した◯◯に誤り」) */
const NAMES: Record<AnswerKey, { condition: string; input: string }> = {
	legal_form: { condition: "団体の種類", input: "団体の種類" },
	pref: { condition: "所在地", input: "所在地" },
	founded: { condition: "設立からの年数", input: "設立年月" },
	active_since: { condition: "活動実績の年数", input: "活動を始めた時期" },
	employees: { condition: "従業員数", input: "従業員数" },
	members: { condition: "活動人数", input: "活動人数" },
	invested: { condition: "投資家からの出資", input: "投資家からの出資の有無" },
	can_advance_money: { condition: "費用の立て替え", input: "費用の立て替え" },
};

/** 合わない条件の項目 (同じ項目の条件が 2 つあっても 1 回) */
const missed = (v: Pick<Verdict, "out">): AnswerKey[] => [...new Set(v.out.map((m) => m.key))];

/** 「所在地の条件に合わないため」「所在地と従業員数の条件に合わないため」「所在地、設立からの年数、従業員数の条件に合わないため」 */
const because = (keys: readonly AnswerKey[]): string => `${listed(keys.map((k) => NAMES[k].condition))}の条件に合わないため`;

/** 「所在地に」「所在地か従業員数に」「所在地、設立年月、従業員数のどれかに」 */
const wrongInput = (keys: readonly AnswerKey[]): string => {
	const names = keys.map((k) => NAMES[k].input);
	return names.length > 2 ? `${names.join("、")}のどれかに` : `${names.join("か")}に`;
};

/** 対象外の制度の判定の文 */
export const excludedText = (v: Pick<Verdict, "out">): string => `あなたの団体は、${because(missed(v))}対象外です。`;

/** 後払いで、費用の立て替えが難しいと回答した制度の文。応募はできるので「対象外」と書かない。
 * listed は、回答を変える前に選んだおすすめの制度に入っているとき (「入れていません」と書くと、おすすめの画面と食い違う) */
export const advanceText = (listed: boolean): { what: string; next: string } => ({
	what: "助成金が後払いで、費用の立て替えが必要です。",
	next: `立て替えが難しいと回答されているため、${listed ? "おすすめの制度を選び直すと、この制度はおすすめから外れます。" : "おすすめの制度には入れていません。"}`,
});

/** 下書きを新しく作れるか */
export const canCreateDraft = (v: Verdict): boolean => status(v) !== "excluded";

export interface DraftOffer {
	/** 下書きを新しく作れる */
	create: boolean;
	/** 下書きの画面へのボタンの文字。null ならボタンを出さない */
	label: string | null;
	/** ボタンの上に添える文 (添えることが無ければ null) */
	note: string | null;
}

/** 下書きのボタンと文。closed は今回の受付が終わった制度、hasDraft は下書きを作ってある制度 */
export function draftOffer(v: Verdict, closed: boolean, hasDraft: boolean): DraftOffer {
	const create = canCreateDraft(v);
	const label = hasDraft ? "応募書類の下書きを見る" : !create ? null : closed ? "次回に向けて下書きを作る" : "応募書類の下書きを作る";
	return { create, label, note: create ? (closed ? closedText(hasDraft).what + closedText(hasDraft).next : null) : excludedNote(v, hasDraft) };
}

function excludedNote(v: Pick<Verdict, "out">, hasDraft: boolean): string {
	const keys = missed(v);
	const what = hasDraft ? "新しい下書きは作れません。前に作った下書きは残っていて、今も見られます。" : "下書きは作れません。";
	return `${because(keys)}、${what}登録した${wrongInput(keys)}誤りがあるときは、団体の情報を修正してください。`;
}

/** 受付が終わった制度の、下書きについての文 */
export const closedText = (hasDraft: boolean): { what: string; next: string } => ({
	what: "今回の受付は終わりました。",
	next: hasDraft ? "作ってある下書きは、次回の募集の準備に使えます。" : "次回の募集に向けて、先に下書きを作れます。",
});
