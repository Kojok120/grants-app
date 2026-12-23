// rank の進み具合と途中の中身から、待つ画面に出すものを作る純粋関数
import { listed } from "../shared/answers.ts";
import type { RankPreview } from "../shared/api.ts";
import type { CandidateFilter } from "../shared/catalog.ts";
import type { ProgressWith } from "./api.ts";
import { waitView, type WaitStage, type WaitView } from "./wait.ts";

type RankStage = "candidates" | "picks" | "others";
/** 重みは 2026-12-22 の実測の時間の比に近い値 (絞り込みはすぐ終わる) */
const STAGES: readonly WaitStage<RankStage>[] = [
	{ key: "candidates", label: "団体の情報と締切から、候補の制度を絞る", weight: 5 },
	{ key: "picks", label: "団体に合う制度を選ぶ", weight: 80 },
	{ key: "others", label: "今回は見送る制度と、似た活動で採択された団体を選ぶ", weight: 15 },
];
/** writing の total のうち、勧める制度の後に数える分 (見送りと、類似する団体) */
const PARTS = 2;

/** 勧める制度を書き終えたか。モデルは選ぶ数より少なく選ぶこともあるので、次のものが届いたことでも分かる */
export function picksDone(p: ProgressWith<RankPreview> | null): boolean {
	if (p === null) return false;
	if (p.stage === "verify") return true;
	if (p.stage !== "writing") return false;
	const v = p.content?.provisional;
	return (v !== undefined && v.skips.length + v.peers.length > 0) || (p.total !== null && p.done >= p.total - PARTS);
}

export function rankWaitView(p: ProgressWith<RankPreview> | null): WaitView {
	if (p === null) return waitView(STAGES, { key: "candidates" });
	const n = p.content?.provisional.picks.length ?? 0;
	const done = picksDone(p);
	const counts = {
		candidates: p.content ? `${p.content.filter.candidates}件が残りました` : "",
		picks: n === 0 ? "" : done ? `${n}件を選びました` : `${n}件目まで選びました`,
	};
	if (p.stage === "candidates") return waitView(STAGES, { key: "candidates", done: 1, total: 1, counts });
	if (p.stage === "verify") return waitView(STAGES, { key: "others", done: 1, total: 1, counts });
	if (p.stage !== "writing" || p.total === null) return waitView(STAGES, { key: "picks", counts });
	const picks = p.total - PARTS;
	return done ? waitView(STAGES, { key: "others", done: Math.max(0, p.done - picks), total: PARTS, counts }) : waitView(STAGES, { key: "picks", done: p.done, total: picks, counts });
}

/** 対象外の理由の名前。max_age_years と min_age_years は同じ名前にして合わせて数える */
const REASON_LABEL: ReadonlyMap<string, string> = new Map([
	["prefs", "所在地"],
	["min_employees", "従業員数"],
	["min_members", "活動人数"],
	["max_age_years", "設立からの年数"],
	["min_age_years", "設立からの年数"],
	["min_track_years", "活動実績の年数"],
	["company", "団体の種類"],
	["npo", "団体の種類"],
	["nonprofit", "団体の種類"],
	["voluntary", "団体の種類"],
	["individual", "団体の種類"],
	["needs_equity", "投資家からの出資"],
]);
const REASONS_SHOWN = 3;

/** 対象外の理由を件数の多い順に 3 つまで。残りと知らない key は「ほか」にまとめる。0 件のものは出さない */
export function excludedReasons(reasons: readonly { key: string; count: number }[]): { label: string; count: number }[] {
	const named = new Map<string, number>();
	let rest = 0;
	for (const { key, count } of reasons) {
		const label = REASON_LABEL.get(key);
		if (label === undefined) rest += count;
		else named.set(label, (named.get(label) ?? 0) + count);
	}
	const sorted = [...named].map(([label, count]) => ({ label, count })).filter((x) => x.count > 0).sort((x, y) => y.count - x.count);
	rest += sorted.slice(REASONS_SHOWN).reduce((n, x) => n + x.count, 0);
	return [...sorted.slice(0, REASONS_SHOWN), ...(rest > 0 ? [{ label: "ほか", count: rest }] : [])];
}

/** 条件で絞った結果の文。detail は候補から外れた制度の内訳 (外れたものが無ければ null) */
export function filterText(f: CandidateFilter): { main: string; detail: string | null } {
	const { excluded, advance, closed } = f;
	const removed = listed([excluded.count > 0 && "対象外の制度", advance > 0 && "費用の立て替えが必要な制度", closed > 0 && "今回の受付が終了した制度"].filter((x) => x !== false));
	const undecided = f.undecided > 0 ? `（条件に合うかまだ分からない制度${f.undecided}件も含みます）` : "";
	const main =
		f.candidates === 0
			? `制度${f.programs}件のうち、候補になる制度はありませんでした。`
			: removed === ""
				? `制度${f.programs}件すべてを候補にしました${undecided}。`
				: `制度${f.programs}件のうち、${removed}を除いた${f.candidates}件を候補にしました${undecided}。`;
	const why = excludedReasons(excluded.reasons).map((x) => `${x.label} ${x.count}件`).join("、");
	const detail = [excluded.count > 0 && `対象外 ${excluded.count}件${why ? `（${why}）` : ""}`, advance > 0 && `費用の立て替えが必要 ${advance}件`, closed > 0 && `今回の受付が終了 ${closed}件`].filter((x) => x !== false).join("、");
	return { main, detail: detail || null };
}
