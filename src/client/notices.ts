// 画面の上の帯に出す「裏で動いている AI の処理」の知らせを決める純粋関数。
// その処理の画面を開いているあいだは出さない (画面の中に進み具合や結果があるため)
import type { Route } from "./router.ts";

export type JobKind = "hp" | "rank" | "draft" | "revise";
export interface JobStatus {
	kind: JobKind;
	/** 見本の団体の処理 */
	sample: boolean;
	/** 下書きの制度 */
	programId: string | null;
	state: "running" | "done" | "failed";
	/** 始めた時刻 (running のときだけ使う) */
	startedAt: number;
	/** 結果をまだ使っていない */
	held: boolean;
	/** 使う前に、団体の情報を置き換えてよいかを聞く (held のときだけ) */
	asks: boolean;
}

export interface Notice extends JobStatus {
	key: string;
	/** 例: おすすめの制度を選んでいます */
	text: string;
	/** 押す所の文 (例: 結果を見る) */
	action: string;
	to: Route;
}

const TEXTS: Record<JobKind, Record<JobStatus["state"], string>> = {
	hp: { running: "ホームページを読み取っています", done: "ホームページを読み取りました", failed: "ホームページを読み取れませんでした" },
	rank: { running: "おすすめの制度を選んでいます", done: "おすすめの制度を選びました", failed: "おすすめの制度を選べませんでした" },
	draft: { running: "応募書類の下書きを作っています", done: "応募書類の下書きができました", failed: "応募書類の下書きを作れませんでした" },
	revise: { running: "応募書類の下書きを修正しています", done: "応募書類の下書きを修正しました", failed: "応募書類の下書きを修正できませんでした" },
};
const DONE_ACTION: Record<JobKind, string> = { hp: "内容を確認する", rank: "結果を見る", draft: "下書きを見る", revise: "修正を見る" };
const actionOf = (j: JobStatus): string => (j.state === "running" ? "進み具合を見る" : j.state === "failed" ? "理由を見る" : DONE_ACTION[j.kind]);

/** その処理の進み具合・結果・失敗の理由が出ている画面 */
function screenOf(j: JobStatus): Route {
	if (j.programId !== null) return { name: "draft", id: j.programId };
	if (j.kind === "rank") return { name: "plan" };
	return j.state === "done" ? { name: "profile" } : { name: "main" };
}
const isSame = (a: Route, b: Route): boolean => a.name === b.name && ("id" in a ? a.id : null) === ("id" in b ? b.id : null);

/** 今の画面で出す知らせ。ホームページの読み取りはいつも自分の団体のものなので、見本を試しているあいだも出す */
export function noticesFor(jobs: readonly JobStatus[], route: Route, sample: boolean): Notice[] {
	return jobs.flatMap((j) => {
		if (j.kind !== "hp" && j.sample !== sample) return [];
		const to = screenOf(j);
		// 使っていない結果は、どの画面にも出ていない。ただし置き換えてよいかは、入口の画面では画面の中で聞く (Main.tsx)
		if (j.held ? j.asks && route.name === "main" : isSame(to, route)) return [];
		return [{ ...j, key: `${j.kind} ${j.programId ?? ""}`, text: TEXTS[j.kind][j.state], action: actionOf(j), to }];
	});
}

/** できた下書きの見分け。作り直すと、あいだに「作っています」が挟まるので、同じ制度でも次は新しく届いたものになる */
const draftKey = (j: JobStatus): string => `${j.sample} ${j.programId ?? ""}`;
/** できた下書きのうち、known に無い (新しく届いた) もの。next は、次に比べるときの known */
export function newDrafts(jobs: readonly JobStatus[], known: ReadonlySet<string>): { fresh: JobStatus[]; next: ReadonlySet<string> } {
	const done = jobs.filter((j) => j.kind === "draft" && j.state === "done");
	return { fresh: done.filter((j) => !known.has(draftKey(j))), next: new Set(done.map(draftKey)) };
}

/** 2 件以上あるときの、まとめた文 (例: 進行中 1件、完了 1件) */
export function noticeSummary(list: readonly Pick<Notice, "state">[]): string {
	const n = (s: Notice["state"]) => list.filter((x) => x.state === s).length;
	return [
		["進行中", n("running")] as const,
		["完了", n("done")] as const,
		["失敗", n("failed")] as const,
	]
		.filter(([, c]) => c > 0)
		.map(([label, c]) => `${label} ${c}件`)
		.join("、");
}
