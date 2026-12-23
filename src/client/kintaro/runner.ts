// 画面の線を地面にして走る金太郎。足もとの位置を 1 つ持ち、1 コマごとに動かして体 (body.ts) に描かせる。
// 線の位置は毎コマ測り直すので、行の高さが変わっても、画面を送っても付いていく。乗っている線が画面から消えたら、その場に浮いたまま次の指示を待つ。
// 動きの指示 (runTo・jumpTo など) は、終わると進む Promise を返す。同時に出せるのは 1 つ。signal が中止されたら、全部を片付けて待っている指示を失敗にする
import type { Body } from "./body.ts";
import { along, approach, BODY, entrySide, hop, isFar, isInView, isOut, jumpPoint, LEAVE_RATE, lerp, PACE, planJump, RUN_SPEED, runStep, runTop, type Span, type View } from "./motion.ts";
import type { Look, Mode, Prop } from "./pose.ts";

/** 画面の上の位置を測れるもの (HTMLElement など) */
export interface Box {
	readonly isConnected: boolean;
	getBoundingClientRect(): Pick<DOMRect, "left" | "right" | "top" | "bottom" | "width">;
}
/** 足を置く線。要素の上か下の端 */
export interface Line {
	el: Box;
	edge: "top" | "bottom";
	/** 使ってよいのは、左の端からこの割合より右だけ (文字の上に立たないように) */
	from?: number;
	/** 線を上げる px */
	lift?: number;
}
export const top = (el: Box, more: Omit<Line, "el" | "edge"> = {}): Line => ({ el, edge: "top", ...more });
export const bottom = (el: Box, more: Omit<Line, "el" | "edge"> = {}): Line => ({ el, edge: "bottom", ...more });

export interface Clock {
	request(f: (now: number) => void): number;
	cancel(id: number): void;
}
const SCREEN: Clock = { request: (f) => requestAnimationFrame(f), cancel: (id) => cancelAnimationFrame(id) };

export interface RunnerOptions {
	/** 動く範囲。位置はこの左上から測る */
	stage: Box;
	body: Body;
	view: () => View;
	signal: AbortSignal;
	size: number;
	prop?: Prop;
	/** 走る速さ (1 秒に、背の高さの何倍) */
	speed?: number;
	/** 走る以外の動きの速さの倍率。走りには掛けない */
	pace?: number;
	clock?: Clock;
}

interface RunOptions {
	/** 着く前に速さを落とす */
	brake?: boolean;
	rate?: number;
	/** 1 コマ進むたびに、いまの x を渡す */
	onMove?: (x: number) => void;
	/** 真になったら、着く前でもやめる */
	stop?: () => boolean;
}

export type Runner = ReturnType<typeof createRunner>;

export function createRunner({ stage, body, view, signal, size, prop = "lens", speed = RUN_SPEED.normal, pace = PACE, clock = SCREEN }: RunnerOptions) {
	const look: Look = { x: 0, y: 0, dir: 1, size, mode: "stand", prop, phase: 0, t: 0, rising: false, squash: 0, pace };
	let ground: Line | null = null;
	/** いましている動き。step が真を返したら終わり */
	let job: { step: (dt: number) => boolean; ok: () => void; fail: (reason: unknown) => void } | null = null;
	let last: number | null = null;
	let ticket = 0;
	let gone: { reason: unknown } | null = null;

	const width = () => stage.getBoundingClientRect().width;

	/** 線の位置。画面から消えていれば null */
	function at({ el, edge, from = 0, lift = 0 }: Line): Span | null {
		if (!el.isConnected) return null;
		const r = el.getBoundingClientRect();
		if (r.width === 0) return null;
		const box = stage.getBoundingClientRect();
		return { x0: r.left - box.left + from * r.width, x1: r.right - box.left, y: (edge === "top" ? r.top : r.bottom) - box.top - lift };
	}
	function sees({ el, edge }: Line): boolean {
		if (!el.isConnected) return false;
		const r = el.getBoundingClientRect();
		return isInView(edge === "top" ? r.top : r.bottom, r.width, look.size, view());
	}

	function frame(now: number): void {
		// 別のタブを見ていて間が空いても、戻ったときに一気に進めない
		const dt = last === null ? 0 : Math.min(0.05, (now - last) / 1000);
		last = now;
		look.t += dt;
		look.squash = Math.max(0, look.squash - dt * 2.6 * pace);
		const here = ground && look.mode !== "jump" ? at(ground) : null;
		// 行の高さが変わっても、すべるように付いていく
		if (here) look.y = lerp(look.y, here.y, approach(9, dt));
		const doing = job;
		if (doing) {
			try {
				if (doing.step(dt)) {
					job = null;
					doing.ok();
				}
			} catch (e) {
				job = null;
				doing.fail(e);
			}
		}
		if (gone) return;
		body.draw(look, dt);
		ticket = clock.request(frame);
	}

	const act = (step: (dt: number) => boolean) =>
		new Promise<void>((ok, fail) => {
			if (gone) return fail(gone.reason);
			job = { step, ok, fail };
		});

	/** 片付ける。待っている指示は reason で失敗する */
	function remove(reason: unknown = new Error("片付けた後の指示")): void {
		if (gone) return;
		gone = { reason };
		signal.removeEventListener("abort", onAbort);
		clock.cancel(ticket);
		body.remove();
		const left = job;
		job = null;
		left?.fail(reason);
	}
	const onAbort = () => remove(signal.reason);
	signal.addEventListener("abort", onAbort);
	if (signal.aborted) onAbort();
	else ticket = clock.request(frame);

	const setMode = (mode: Mode) => {
		if (look.mode !== mode) look.t = 0;
		look.mode = mode;
	};

	/** cond が真になるまで、長くて max 秒、その姿でいる。いつも 1 コマは待つ */
	function until(cond: () => boolean, mode: Mode, max = Infinity): Promise<void> {
		setMode(mode);
		let t = 0;
		return act((dt) => (t += dt) >= max || cond());
	}
	/** 1 コマ待つ */
	const nextFrame = () => act(() => true);
	/** 見つけて喜ぶ (頭の上に「!」) */
	const found = (sec: number) => {
		look.t = 0;
		return until(() => false, "found", sec);
	};

	/** 今の線の上を x まで走る */
	async function runTo(x: number, { brake = true, rate = 1, onMove, stop }: RunOptions = {}): Promise<void> {
		if (Math.abs(x - look.x) < 3) return;
		look.dir = x > look.x ? 1 : -1;
		setMode("run");
		const k = look.size / BODY;
		const max = runTop(look.size, speed, rate);
		let v = 0;
		let sinceDust = 0;
		await act((dt) => {
			const left = Math.abs(x - look.x);
			const step = runStep({ v, top: max, left, brake }, dt);
			v = step.v;
			look.x += look.dir * step.move;
			look.phase += step.move / (13 * k * 1.5);
			sinceDust += step.move;
			if (sinceDust > 120 * k) {
				sinceDust = 0;
				body.dust(look, "behind");
			}
			onMove?.(look.x);
			return left - step.move < 0.5 || stop?.() === true;
		});
		if (brake) setMode("stand");
	}

	/** 別の線の x へ飛び移る。飛んでいるあいだに線が消えたら、最後に見えていた高さに下りる */
	async function jumpTo(line: Line, x: number, { size: to, low }: { size?: number; low?: boolean } = {}): Promise<void> {
		if (Math.abs(x - look.x) >= 2) look.dir = x > look.x ? 1 : -1;
		look.squash = 1;
		await act(() => look.squash < 0.4);
		const target = at(line);
		if (!target) return;
		const from = look.size;
		const jump = planJump({ x: look.x, y: look.y }, { x, y: target.y }, from, pace, low);
		setMode("jump");
		ground = null;
		let t = 0;
		let toY = target.y;
		await act((dt) => {
			t = Math.min(1, t + dt / jump.time);
			if (to !== undefined) look.size = lerp(from, to, t);
			toY = lerp(toY, at(line)?.y ?? toY, approach(9, dt));
			const p = jumpPoint(jump, toY, t);
			look.rising = p.y < look.y;
			look.x = p.x;
			look.y = p.y;
			return t >= 1;
		});
		ground = line;
		look.squash = 1;
		body.dust(look, "around");
		await until(() => false, "stand", 0.22 / pace);
	}

	/** 線の x まで、走る・飛ぶをつないで行く */
	async function goTo(line: Line, x: number): Promise<void> {
		const to = at(line);
		if (!to) return;
		if (ground && ground.el === line.el && ground.edge === line.edge) return runTo(x);
		const { off, land } = hop(look, ground && at(ground), to, x);
		if (Math.abs(off - look.x) > 24) await runTo(off, { brake: false });
		await jumpTo(line, land);
		if (Math.abs(x - look.x) > 8) await runTo(x);
	}

	/** 画面の外へ走り去る */
	const runOff = (dir: 1 | -1) => runTo(dir > 0 ? width() + 90 : -90, { brake: false, rate: LEAVE_RATE });

	return {
		look,
		remove,
		at,
		sees,
		until,
		nextFrame,
		found,
		runTo,
		jumpTo,
		runOff,
		width,
		get ground() {
			return ground;
		},
		/** 乗っている線を、姿はそのままで取り替える (null で、どの線にも乗っていないことにする) */
		standOn(line: Line | null) {
			ground = line;
		},
		/** 走らずに置く。線の上の x か、線が無ければその場 */
		place(line: Line, x: number) {
			ground = line;
			look.x = x;
			look.y = at(line)?.y ?? look.y;
		},
		isOut: () => isOut(look.x, width()),
		isFar(line: Line) {
			const to = at(line);
			return to !== null && isFar(look.y, to.y, look.size);
		},
		/** 線の、左の端から f の割合の所へ行く。近ければ走る・飛ぶ。遠ければ飛ばずに、画面の端から出て、行き先の線の端から入る */
		async travel(line: Line, f: number): Promise<void> {
			const to = at(line);
			if (!to) return;
			const out = isOut(look.x, width());
			if (!out && !isFar(look.y, to.y, look.size)) return goTo(line, along(to, f));
			if (!out) await runOff(look.x > width() / 2 ? 1 : -1);
			const now = at(line);
			if (!now) return;
			ground = line;
			look.y = now.y;
			look.x = entrySide(now, width()) > 0 ? width() + 70 : -70;
			await runTo(along(now, f));
		},
	};
}
