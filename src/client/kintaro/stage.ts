// 場面 (scene*.ts) が画面を見るための窓口。線になる要素は data-kt の印で探す (CSS のクラス名では探さない)。
// 印の付いた要素は、画面を描き直すたびに変わる。描き直しは onChange で知る
import type { Box, Runner, RunnerOptions } from "./runner.ts";

/** data-kt の印を付けた要素 */
export interface Mark extends Box {
	readonly dataset: DOMStringMap;
	readonly style: Pick<CSSStyleDeclaration, "setProperty">;
}
/**
 * 印の名前。
 * - still: 止まった絵
 * - head: 画面の見出しの行 / heading: 節の見出し / bar: 進み具合の棒 / sheet: 書類
 * - row: 届いた中身の行。先に行だけがあるものは data-kt-state が waiting か done / next: 次に決まる行
 * - item: 書いている項目。data-kt-key と data-kt-state (waiting・done) / line: その項目の、線を引く所 (data-kt-key が同じ)
 */
export type MarkName = "still" | "head" | "heading" | "bar" | "sheet" | "row" | "next" | "item" | "line";

export interface Stage {
	/** 中止されたら、この場面は終わり (画面を離れた・動きを減らす設定になった) */
	signal: AbortSignal;
	/** 幅 760px 以下 */
	phone: boolean;
	/** 止まった絵を、はじめから隠してある (走ってきてから止まった絵に替わる場面) */
	startsAway: boolean;
	/** 動く範囲そのもの */
	floor: Box;
	one(name: MarkName): Mark | null;
	all(name: MarkName): Mark[];
	/** 走る姿を出す */
	enter(opts: Pick<RunnerOptions, "size" | "prop" | "speed">): Runner;
	/** 止まった絵を隠す・出す */
	hideStill(away: boolean): void;
	/** 画面を描き直した直後に呼ぶもの */
	onChange(f: () => void): void;
	sleep(ms: number): Promise<void>;
	/** その印の要素が画面に入るまで待つ */
	appeared(name: MarkName): Promise<void>;
	/** その印の要素が押されるまで待つ */
	clicked(name: MarkName): Promise<void>;
}

export type Scene = (stage: Stage) => Promise<void>;

/** なければ止まる印。無いまま動かず、呼ぶ側 (useKintaro.ts) が止まった絵に戻す */
export function need(stage: Stage, name: MarkName): Mark {
	const el = stage.one(name);
	if (!el) throw new Error(`動きの印 (data-kt="${name}") が画面にありません`);
	return el;
}
