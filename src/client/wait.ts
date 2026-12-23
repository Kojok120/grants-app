// AI を待つあいだの表示の計算 (純粋関数)。段階の一覧・棒・読み上げの文を、サーバーから届いた進み具合だけから作る。
// 時間から推測して進めるものはここに無い (経過の時間は components/Wait.tsx の Elapsed が別に出す)。
// 使い方: API ごとに段階の並び (WaitStage) と「いまの段階・その中の進み」を決めて waitView に渡す (read-hp は hpWait.ts)
export interface WaitStage<K extends string = string> {
	key: K;
	/** 段階の名前 (例: ページを読む) */
	label: string;
	/** 棒の中でこの段階が占める重み (比だけを見る) */
	weight: number;
}

export type StepState = "done" | "now" | "todo";
export interface WaitStep {
	key: string;
	label: string;
	state: StepState;
	/** 段階の右に出す件数 (例: 4ページ)。無ければ空文字 */
	count: string;
}
export interface WaitView {
	steps: WaitStep[];
	/** 棒の長さ (0〜1) */
	ratio: number;
	/** 読み上げの文。段階が変わったときだけ変わる (件数を入れない) */
	announce: string;
}

export interface WaitNow<K extends string = string> {
	/** いまの段階 */
	key: K;
	/** その段階の中で終わった分 / 全体。数えられなければ省く */
	done?: number;
	total?: number | null;
	/** 段階ごとの件数の文 (まだの段階の分は出さない) */
	counts?: Partial<Record<K, string>>;
}

export function waitView<K extends string>(stages: readonly WaitStage<K>[], now: WaitNow<K>): WaitView {
	const at = stages.findIndex((s) => s.key === now.key);
	const steps = stages.map((s, i): WaitStep => {
		const state = i < at ? "done" : i === at ? "now" : "todo";
		return { key: s.key, label: s.label, state, count: state === "todo" ? "" : (now.counts?.[s.key] ?? "") };
	});
	const sum = (xs: readonly WaitStage<K>[]) => xs.reduce((n, s) => n + s.weight, 0);
	const part = now.total ? Math.min(1, (now.done ?? 0) / now.total) : 0;
	const cur = stages[at];
	return {
		steps,
		ratio: cur ? (sum(stages.slice(0, at)) + cur.weight * part) / sum(stages) : 0,
		announce: cur ? `${stages.length}段階のうち${at + 1}番目、「${cur.label}」を処理中です` : "",
	};
}

/** 経過の時間を「0:24」の形にする */
export function elapsedText(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
