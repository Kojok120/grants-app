// 走る金太郎の動きの計算 (純粋関数)。位置は、動く範囲 (data-kt-stage の要素) の左上から測った px。
// 速さは作者が決めた値で、変えない。走りは「1 秒に背の高さの何倍」だけで決まり、PACE は掛けない

/** 走る以外の動き (飛び移り・着地・虫めがね・喜ぶ) の速さの倍率 */
export const PACE = 0.66;
/** 走る速さ (1 秒に、背の高さの何倍進むか) */
export const RUN_SPEED = { normal: 2.1, writing: 2.3, notice: 3.4, noticePhone: 2.4 } as const;
/** 画面の外へ走り去るときの、走る速さの倍率 */
export const LEAVE_RATE = 1.15;
/** 絵の中の、足から頭までの長さ。絵の 1 目盛りの px は size / BODY */
export const BODY = 134;

export const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** 1 秒に rate の割合で目標へ寄せるときの、dt 秒の分の割合。コマの間隔が変わっても同じ速さになる */
export const approach = (rate: number, dt: number): number => 1 - Math.exp(-dt * rate);

// ---------- 走る ----------

interface RunNow {
	/** いまの速さ (px/秒) */
	v: number;
	/** 出してよい一番の速さ (px/秒) */
	top: number;
	/** 行き先までの残り (px) */
	left: number;
	/** 着く前に速さを落とす */
	brake: boolean;
}
export const runTop = (size: number, speed: number, rate = 1): number => speed * size * rate;

/** 走りの 1 コマ。move は進む長さ (px) */
export function runStep({ v, top, left, brake }: RunNow, dt: number): { v: number; move: number } {
	let next = Math.min(top, v + top * 2.6 * dt);
	if (brake) next = Math.min(next, Math.max(top * 0.3, left * 3.2));
	return { v: next, move: Math.min(left, next * dt) };
}

// ---------- 飛び移る ----------

export interface Point {
	x: number;
	y: number;
}
export interface Jump {
	from: Point;
	x: number;
	/** 踏み切りから頂点までの高さ */
	rise: number;
	/** 掛ける時間 (秒) */
	time: number;
}
/** 頂点は、飛ぶ前と着く先の高い方より少なくともこれだけ上 (px) */
const OVER = 10;
const apexOf = (from: number, to: number, rise: number): number => Math.min(from, to) - Math.max(OVER, rise - Math.max(0, from - to));

/** 飛び方を決める。low は、上の帯の中のように上に空きの無い所での低い飛び方 */
export function planJump(from: Point, to: Point, size: number, pace: number, low = false): Jump {
	const climb = from.y - to.y;
	const rise = low ? Math.max(12, climb + OVER) : Math.max(26, climb + 30, (46 * size) / BODY);
	const apex = apexOf(from.y, to.y, rise);
	const up = Math.sqrt(from.y - apex);
	const down = Math.sqrt(to.y - apex);
	// 飛び降りる勢いが、1 秒に背の高さの 5 倍を超えない長さにする
	const fall = (2 * Math.max(up, down) * (up + down)) / (size * 5);
	const across = Math.abs(to.x - from.x) / (size * 2.6);
	return { from, x: to.x, rise, time: clamp(Math.max(fall, across), 0.72, 1.7) / pace };
}

/** 飛んでいる途中の位置。t は 0〜1、toY は着く先のいまの高さ (飛んでいるあいだに行が動いても、そこへ着く) */
export function jumpPoint({ from, x, rise }: Jump, toY: number, t: number): Point {
	const apex = apexOf(from.y, toY, rise);
	const up = from.y - apex;
	const down = toY - apex;
	const top = Math.sqrt(up) / (Math.sqrt(up) + Math.sqrt(down));
	const y = t < top ? apex + up * (1 - t / top) ** 2 : apex + down * ((t - top) / (1 - top)) ** 2;
	return { x: lerp(from.x, x, t), y };
}

// ---------- 線 ----------

/** 足を置ける所 */
export interface Span {
	x0: number;
	x1: number;
	y: number;
}
/** 線の左の端から f (0〜1) の割合の位置 */
export const along = ({ x0, x1 }: Span, f: number): number => lerp(x0, x1, f);

/** 別の線の x へ移るときに、今の線で踏み切る所と、着く所 */
export function hop(at: Point, here: Span | null, to: Span, x: number): { off: number; land: number } {
	const gap = clamp(Math.abs(to.y - at.y) * 0.3 + 30, 34, 100);
	const land = clamp(at.x + (x > at.x ? gap : -gap), to.x0 + 14, to.x1 - 14);
	const off = clamp(land - (land < at.x ? -gap : gap), here?.x0 ?? at.x, here?.x1 ?? at.x);
	return { off, land };
}

/** 飛び移るには高さが離れすぎている */
export const isFar = (y: number, toY: number, size: number): boolean => Math.abs(toY - y) > size * 3.6;
/** 動く範囲の左右の外にいる */
export const isOut = (x: number, width: number): boolean => x < -40 || x > width + 40;
/** 外から入るときの側。線の端が近い側から入る */
export const entrySide = ({ x0, x1 }: Span, width: number): -1 | 1 => (x0 < width - x1 ? -1 : 1);

/** 見えている範囲 (ウィンドウの上の端から測った px)。top は上の帯の下の端 */
export interface View {
	top: number;
	bottom: number;
}
/** 線が画面に見えていて、立っても頭が上の帯に隠れないか。y は線の高さ (ウィンドウの上の端から) */
export const isInView = (y: number, width: number, size: number, view: View): boolean => width > 60 && y - size > view.top && y < view.bottom;

/** 今いる所から線までの遠さ。線の上の x の範囲にいれば、高さの差だけ */
export const distance = (at: Point, { x0, x1, y }: Span): number => Math.abs(y - at.y) + Math.max(0, x0 - at.x, at.x - x1);

/** 次に回ってよい線を、近い順に 3 本まで。背の高さの 3 倍より遠い線へは行かない (画面を飛び回って、うるさくならないように) */
export function nearby<T extends { span: Span }>(lines: readonly T[], at: Point, size: number): T[] {
	return lines
		.map((line) => ({ line, d: distance(at, line.span) }))
		.filter(({ d }) => d < size * 3)
		.sort((a, b) => a.d - b.d)
		.slice(0, 3)
		.map(({ line }) => line);
}
