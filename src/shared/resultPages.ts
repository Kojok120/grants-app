// 過去の採択先 (賞は受賞者) が載っている、実施者の公式ページへのリンク。
// 団体名はアプリに並べない (転載してよいか確かめられていないため)。リンクは、開けることを確かめたものだけが入っている
import type { Program, ResultPage } from "./programs.ts";

type WithPages = Pick<Program, "kind" | "resultPages">;

export const winnersLabel = (kind: Program["kind"]): string => (kind === "賞" ? "過去の受賞者" : "過去の採択先");

/** 制度の詳細の、リンクの下に添える文 */
export const winnersNote = (kind: Program["kind"]): string => (kind === "賞" ? "実施者の公式ページで、受賞した団体や人を確認できます。" : "実施者の公式ページで、採択された団体を確認できます。");

/** リンクの文字。年度や回ごとのページならその名前、1 つにまとまったページなら「一覧」 */
export const pageText = (page: ResultPage): string => page.label ?? "一覧";

/** 「制度を探す」の一覧に出す 1 つのリンク。いちばん新しいページを、短い名前で (「2025年度 第6回」は「2025年度」) */
export function latestResult({ resultPages }: WithPages): { text: string; url: string } | null {
	const page = resultPages[0];
	return page ? { text: pageText(page).replace(/\s.*$/, ""), url: page.url } : null;
}
