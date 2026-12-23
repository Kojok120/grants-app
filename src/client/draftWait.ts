// 下書きを作る進み具合と途中の中身から、待つ画面に出すものを作る純粋関数。
// 届いた行だけから作るので、答え直しで中身が空に戻れば表示も戻る
import { SECTION_HEADINGS, SECTION_KEYS, type Draft, type DraftPreview, type SectionKey } from "../shared/api.ts";
import type { ProgressWith } from "./api.ts";
import type { StepState } from "./wait.ts";

export interface DraftWaitView {
	/** いましていること (例: 「取り組みの内容」を書いています) */
	now: string;
	/** 書き終えた数の文。まだ書き始めていなければ空文字 */
	count: string;
	/** 読み上げの文。段階 (考える・書く・確かめる) が変わったときだけ変わる */
	announce: string;
	title: string | null;
	summary: string | null;
	/** 目次の印。section=書き終えた本文 */
	sections: { key: SectionKey; heading: string; state: StepState; section: Draft["sections"][number] | null }[];
}

export function draftWaitView(p: ProgressWith<DraftPreview> | null): DraftWaitView {
	const got = p?.content?.provisional ?? { title: null, summary: null, sections: [] };
	const writing = p?.stage === "writing" ? p : null;
	const current = writing?.section ?? null;
	const sections = SECTION_KEYS.map((key) => {
		const section = got.sections.find((s) => s.key === key) ?? null;
		const state: StepState = section ? "done" : key === current ? "now" : "todo";
		return { key, heading: SECTION_HEADINGS[key], state, section };
	});
	const total = SECTION_KEYS.length;
	const done = p?.stage === "verify" ? total : (writing?.done ?? 0);
	const base = { title: got.title, summary: got.summary, sections, count: writing || p?.stage === "verify" ? `${total}項目のうち${done}項目を書き終えました` : "" };
	if (p?.stage === "verify") return { ...base, now: "書いた内容を確かめています", announce: "書いた内容を確かめています" };
	if (writing) {
		const now = current ? `「${SECTION_HEADINGS[current]}」を書いています` : done >= total ? "団体への質問と、確認事項を書いています" : done === 0 ? "タイトルとサマリーを書いています" : "下書きを書いています";
		return { ...base, now, announce: "下書きを書いています" };
	}
	return { ...base, now: "下書きの内容を考えています", announce: "下書きの内容を考えています" };
}

/** 修正を待つあいだの段階の文。画面と読み上げの両方に使う (数を入れない) */
export function reviseStage(p: Pick<ProgressWith<DraftPreview>, "stage"> | null): string {
	if (p?.stage === "writing") return "修正する文を書いています";
	if (p?.stage === "verify") return "修正した文を確かめています";
	return "修正の内容を考えています";
}
