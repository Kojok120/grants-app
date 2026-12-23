// おすすめの制度 (/plan) の画面に出すものを、rank の結果と programs.json から作る純粋関数。
// 日付と応募可否は、保存した結果でなく画面を開いた日 (日本時間) と今の団体の情報から出す。
// 制度のデータを作り直した後は、保存済みの結果に programs.json に無い id が残ることがあるので、無いものは飛ばす
import type { RankPeer, RankPeerAward, RankPick, RankSkip } from "./api.ts";
import { deadlineView, isClosed, type DeadlineView, type Today } from "./catalog.ts";
import { canCreateDraft } from "./fit.ts";
import { gate, status, type AnswerKey, type Answers, type Status } from "./gate.ts";
import type { Program } from "./programs.ts";

type Find = (id: string) => Program | undefined;

/** 開いた日から締切までの日数 (当日は 0、過ぎていれば負) */
export const daysUntil = (closes: string, todayIso: string): number => Math.round((Date.parse(closes) - Date.parse(todayIso)) / 86_400_000);

/** 締切までの残り。日付が無いか、過ぎていれば null */
export function daysLeftText(closes: string | null, todayIso: string): string | null {
	if (closes === null || isClosed(closes, todayIso)) return null;
	const n = daysUntil(closes, todayIso);
	return n === 0 ? "今日が締切" : `あと${n}日`;
}

/** 今の募集に応募できる制度 (節 1) か: 締切が確定でまだ過ぎていないものと、通年のもの。予定・見込み・未定と、締切が過ぎたものは次回に向けて準備する */
export function isNow(p: Pick<Program, "closes" | "dateBasis">, todayIso: string): boolean {
	if (isClosed(p.closes, todayIso)) return false;
	return p.dateBasis === "通年" || (p.dateBasis === "確定" && p.closes !== null);
}

export interface PlanItem {
	pick: RankPick;
	program: Program;
	deadline: DeadlineView;
	/** 未入力のため応募できるか決まらない項目 */
	ask: AnswerKey[];
	/** 下書きを新しく作れるか (団体の情報を変えた後の古い結果には、今は対象外の制度が残ることがある) */
	canDraft: boolean;
}

export interface PlanPicks {
	/** 節 1「応募をおすすめする制度」 */
	now: PlanItem[];
	/** 節 2「次回の募集に向けて準備する制度」 */
	next: PlanItem[];
}

/** おすすめの制度を 2 つの節に分ける。どちらも並びは rank の順 (勧める順) のまま */
export function splitPicks(picks: readonly RankPick[], find: Find, a: Answers, today: Today): PlanPicks {
	const out: PlanPicks = { now: [], next: [] };
	for (const pick of picks) {
		const program = find(pick.id);
		if (!program) continue;
		const v = gate(a, program.terms, program.closes, today.date);
		const ask = [...new Set(v.ask.map((m) => m.key))];
		out[isNow(program, today.iso) ? "now" : "next"].push({ pick, program, deadline: deadlineView(program, today.iso, true), ask, canDraft: canCreateDraft(v) });
	}
	return out;
}

/** 結果の上に出す知らせ。stale=団体の情報が変わった / gone=選んだ制度が今のデータに 1 つも無い / expired=締切が過ぎて、応募をおすすめする制度 (節 1) が残っていない */
export type PlanNotice = "stale" | "gone" | "expired";

export function noticeOf(picks: readonly RankPick[], shown: PlanPicks, stale: boolean): PlanNotice | null {
	if (picks.length > 0 && shown.now.length + shown.next.length === 0) return "gone";
	if (stale) return "stale";
	return shown.now.length === 0 && shown.next.some((x) => x.deadline.closed) ? "expired" : null;
}

export interface PeerAwardRow {
	award: RankPeerAward;
	program: Program;
	status: Status;
	/** 対象外なら、最初に合わなかった条件。立て替えが必要な制度なら、立て替えについての回答 */
	reason: string | null;
	/** 今回の受付は終了 */
	closed: boolean;
	/** 「今回は見送りをおすすめする制度」にも入っている (条件に合うとだけ書くと、応募をすすめているように見える) */
	skipped: boolean;
}

export interface PeerRow {
	org: string;
	what: string;
	/** 団体名に付ける公式ページ (結果を確かめられるもののうち、一番新しい採択のもの) */
	url: string | null;
	awards: PeerAwardRow[];
}

/** 類似する団体と、採択された制度ごとのこの団体の応募可否 */
export function peerRows(peers: readonly RankPeer[], skips: readonly RankSkip[], find: Find, a: Answers, today: Today): PeerRow[] {
	const skipped = new Set(skips.map((s) => s.id));
	return peers.flatMap((p) => {
		const awards = p.awards.flatMap((award): PeerAwardRow[] => {
			const program = find(award.programId);
			if (!program) return [];
			const v = gate(a, program.terms, program.closes, today.date);
			return [{ award, program, status: status(v), reason: v.out[0]?.rule ?? v.advance[0]?.have ?? null, closed: isClosed(program.closes, today.iso), skipped: skipped.has(program.id) }];
		});
		if (awards.length === 0) return [];
		return [{ org: p.org, what: p.what, url: awards.find((x) => x.award.url !== null)?.award.url ?? null, awards }];
	});
}

/** 採択の年・結果・額 (例: 2021年 採択 10万円) */
export function awardText(a: Pick<RankPeerAward, "year" | "result" | "amountYen">): string {
	const yen = a.amountYen;
	const amount = yen === null ? null : yen > 0 && yen % 10_000 === 0 ? `${(yen / 10_000).toLocaleString("ja-JP")}万円` : `${yen.toLocaleString("ja-JP")}円`;
	return [`${a.year}年`, a.result, amount].filter((x) => x !== null).join(" ");
}

export const skipRows = (skips: readonly RankSkip[], find: Find): { program: Program; reason: string }[] =>
	skips.flatMap((s) => {
		const program = find(s.id);
		return program ? [{ program, reason: s.reason }] : [];
	});
