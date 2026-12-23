// モデルが書いた短い文の検査 (純粋関数): 作った日を前提にした言葉、です・ます調、元の文の写し。
// rank の理由・見送りの理由・不足している情報・類似する団体の説明に使う
import { norm } from "./text.ts";

/**
 * 作った日を前提にした言葉。結果はブラウザに保存され、見本は静的なデータとして後日も読まれるので使わせない。
 * 締切そのものは画面が日付で出す
 */
const RELATIVE_DATE: readonly RegExp[] = [
	/本日|今日|明日|明後日|あさって|昨日|目前|間近|直前|当日|もうすぐ|まもなく|間もなく/g,
	/今週|来週|先週|今月|来月|先月|今年度?|来年度?|昨年度?|去年/g,
	// 「交付のあと3か月で」の「あと」(後) は除く
	/(?<!の)(?:あと|残り)\s*[0-9０-９一二三四五六七八九十]+\s*(?:日|週間?|か月|ヶ月|カ月|ヵ月)/g,
	/締切[^。]{0,20}?(?:近い|近く|迫|余裕|時間が[あな])/g,
	/準備の(?:時間|期間)/g,
];

/** 作った日を前提にした言葉 (本日・明日・目前・あと◯日・締切が近い など) を、見つけた順に返す。無ければ空 */
export function relativeDateWords(s: string): string[] {
	const t = s.normalize("NFKC");
	return RELATIVE_DATE.flatMap((re) => [...t.matchAll(re)].map((m) => ({ at: m.index ?? 0, word: m[0] })))
		.sort((a, b) => a.at - b.at)
		.map((x) => x.word);
}

const POLITE_END = /(?:です|ます|ません|ました|でした|でしょう)$/;

/** です・ます調か。文ごとに文末を見る (文末の「。」・閉じ括弧・末尾の括弧書き「（2025年度）」は除いて見る) */
export function isPolite(s: string): boolean {
	const sentences = s
		.split("。")
		.map((x) =>
			x
				.trim()
				.replace(/[（(][^（）()]*[）)]$/, "")
				.replace(/[」』]+$/, "")
				.trim(),
		)
		.filter((x) => x !== "");
	return sentences.length > 0 && sentences.every((x) => POLITE_END.test(x));
}

/** 文末の「。」を外す (画面の一覧は文末に句点を付けない) */
export const dropFinalPeriod = (s: string): string => s.trim().replace(/[。．.]+$/, "").trim();

/** 文の頭の「この制度は」を外す (画面では制度名のすぐ下に出るので要らず、並ぶと同じ出だしが続く)。「この制度の採択例に」などは残す */
export const dropLeadingProgram = (s: string): string => s.replace(/^この制度は、?(?=.)/, "");

/**
 * 言い切っていない理由か: 文末が「検討できます」「検討しやすい規模です」「考えやすいです」「考えられます」など。
 * 「検討できるよう支えます」のように、文の途中にあるだけなら数えない
 */
export function isHedged(s: string): boolean {
	return /(?:検討(?:でき(?:ます|る[^、。]{0,6}です)|しやすい[^、。]{0,6}です)|考え(?:られ(?:ます|る[^、。]{0,6}です)|やすい[^、。]{0,6}です|ることができます))$/.test(dropFinalPeriod(s));
}

/** 「確認が必要です」で終わる文か (見送りの理由になっていない) */
export const endsWithCheck = (s: string): boolean => /確認(?:が必要です|する必要があります|してください)$|確かめ(?:る必要があります|てください)$/.test(dropFinalPeriod(s));

/** することの形 (〜を決める・〜をまとめる・〜を用意する) で終わるか。体言止めと、です・ます調は外れ */
export const isTask = (s: string): boolean => /(?:[うくぐつぬぶむる]|(?<!で|ま)す)$/.test(dropFinalPeriod(s));

/** 書き方に合うものだけを選ぶ。1 つも合わなければ、そのまま返す (書き方だけを理由に、答えを空にしない) */
export function preferred(items: readonly string[], ok: (s: string) => boolean): string[] {
	const good = items.filter(ok);
	return good.length > 0 ? good : [...items];
}

/**
 * モデルへの入力を指す「渡された情報」「与えられたデータ」を、読む人に分かる言い方に直す (as は「下書きに使った」など)。
 * 「参加者に渡した資料」のような、団体の活動の話は直さない
 */
export function rewordGiven(s: string, as: string): string {
	return s.replace(/(?<![にへで])(?:(?:渡された|渡されている|与えられた)(?=(?:団体の|制度の)?(?:情報|データ|資料))|渡した(?=(?:団体の|制度の)?(?:情報|データ)))/g, as);
}

/** 続けて写したとみなす長さ */
export const COPY_RUN = 15;

/**
 * 元の文を写しているか (空白・全角半角の違いは無視)。
 * 元の文から COPY_RUN 字以上を続けて使っている、または 8 字以上の文がまるごと元の文にあるとき true。
 * 短い固有の語 (こども食堂・居場所づくり など) を使うだけなら写しとみなさない
 */
export function copiesSource(text: string, sources: readonly string[]): boolean {
	const t = norm(text);
	const src = sources.map(norm).join("\n");
	if (t.length >= 8 && src.includes(t)) return true;
	for (let i = 0; i + COPY_RUN <= t.length; i++) if (src.includes(t.slice(i, i + COPY_RUN))) return true;
	return false;
}

/** 文に、モデルに見せた採択先の文と同じ並びがあるか (copyCheck が作る) */
export type CopyCheck = (text: string) => boolean;

/**
 * モデルに見せた採択先の文 (sources) の全部を相手に、写しを調べる関数を作る。COPY_RUN 字以上の同じ並びがあれば true。
 * own (団体の入力・制度の情報) にもある並びは、採択先の文から写したとは言えないので数えない。
 * 途中の中身を組み立てるたびに呼ぶので、並びは先に 1 回だけ集めておく
 */
export function copyCheck(sources: readonly string[], own: readonly string[]): CopyCheck {
	const runs = new Set<string>();
	const each = (s: string, f: (run: string) => void): void => {
		const t = norm(s);
		for (let i = 0; i + COPY_RUN <= t.length; i++) f(t.slice(i, i + COPY_RUN));
	};
	for (const s of new Set(sources)) each(s, (run) => runs.add(run));
	for (const s of own) each(s, (run) => runs.delete(run));
	return (text) => {
		let hit = false;
		each(text, (run) => {
			hit ||= runs.has(run);
		});
		return hit;
	};
}

/** 制度の種類ごとの、支払われるお金の呼び方 (表に無い種類は直さない) */
const MONEY: Partial<Record<string, string>> = { 助成金: "助成金", 補助金: "補助金", 賞: "賞金", 委託: "委託費" };

/**
 * 何の支払いかが書かれていない「支払時期」「支払い時期」を、「助成金の支払い時期」のように直す (制度の種類から決める)。
 * すでに「〜金の」「〜費の」が付いていれば直さない
 */
export function clarifyPayment(s: string, kind: string): string {
	const money = MONEY[kind];
	if (!money) return s;
	return s.replace(/(?<![金費料]の)支払い?時期/g, `${money}の支払い時期`);
}

/**
 * 「先払いで」「先払いのため」を、「助成金が先に支払われ、」「助成金が先に支払われるため」に直す (何がいつ支払われるかが分かるように)。
 * 直すのは、文か句の頭 (と「助成金は」の後) にあって、置き換えても文がつながる形だけ
 */
export function spellPrepaid(s: string, kind: string): string {
	const money = MONEY[kind];
	if (!money) return s;
	return s.replace(/(^|[、。]|この制度は)(?:[^、。は]{0,4}金[はが])?先払い(で(?![はもなすあき])、?|のため|なので|です(?=。|$))/g, (_, head: string, tail: string) => {
		const end = tail.startsWith("です") ? "ます" : tail.startsWith("で") ? "、" : tail === "のため" ? "るため" : "るので";
		return `${head}${money}が先に支払われ${end}`;
	});
}
