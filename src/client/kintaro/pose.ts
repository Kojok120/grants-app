// 走る金太郎の姿 (手・持ち物・傾き・脚) の計算 (純粋関数)。座標は絵の中の目盛り (足もとが y=133、頭の上が y=0 あたり)
import { clamp, lerp } from "./motion.ts";

/** stand=立つ / run=走る / jump=飛ぶ / look=虫めがねでのぞく / found=見つけて喜ぶ */
export type Mode = "stand" | "run" | "jump" | "look" | "found";
export type Prop = "lens" | "pencil" | "paper";

export interface Look {
	x: number;
	y: number;
	/** 向き。1 が右 */
	dir: 1 | -1;
	size: number;
	mode: Mode;
	prop: Prop;
	/** 脚の振り (ラジアン)。進んだ長さで増える */
	phase: number;
	/** 今の姿になってからの時間 (秒) */
	t: number;
	/** 飛んでいて上へ向かっている */
	rising: boolean;
	/** 踏み切りと着地の縮み。1 から 0 へ減る */
	squash: number;
	/** 走る以外の動きの速さの倍率 */
	pace: number;
}

export interface Pose {
	/** 虫めがねの中心 */
	lensX: number;
	lensY: number;
	/** 手前の手 */
	handX: number;
	handY: number;
	/** 奥の手 */
	backX: number;
	backY: number;
	/** 体の傾き (度) */
	tilt: number;
	/** 顔が横を向く分 */
	face: number;
	/** 頭の傾き (度) */
	head: number;
	/** 脚の開き。1 で横向きの脚 */
	spread: number;
}
export const REST: Pose = { lensX: 74, lensY: 52, handX: 99, handY: 90, backX: 30, backY: 106, tilt: 0, face: 0, head: 0, spread: 0 };

type Partly = Partial<Pose>;

function base({ mode, phase, t, rising, pace }: Look): Partly {
	const sin = Math.sin(phase);
	const cos = Math.cos(phase);
	switch (mode) {
		case "run":
			return { lensX: 118, lensY: 58 + sin * 3, handX: 101, handY: 84 + sin * 3, backX: 24 + cos * 9, backY: 98 - cos * 6, tilt: 7, face: 6, head: -4 + sin * 2.5, spread: 1 };
		case "jump":
			return { lensX: 116, lensY: 34, handX: 101, handY: 62, backX: 14, backY: 70, tilt: rising ? 6 : -4, face: 6, head: rising ? -6 : 5, spread: 1.6 };
		case "look": {
			const q = t * 1.7 * pace;
			return { lensX: 75 + Math.sin(q) * 2.5, lensY: 53 + Math.cos(q * 0.8) * 2, tilt: 7 + Math.sin(q) * 4, face: 3, head: 3 + Math.sin(q) * 3 };
		}
		case "found":
			return { lensX: 122, lensY: 26, handX: 106, handY: 56, backX: 8, backY: 66, head: Math.sin(t * 5) * 2 };
		case "stand":
			return { lensX: 108, lensY: 74, handX: 94, handY: 98, face: 2, head: Math.sin(t * 2) * 1.5 };
	}
}

/** 鉛筆と書類は、持ち方だけを変える */
function hold({ prop, mode, phase }: Look): Partly {
	const sin = Math.sin(phase);
	if (prop === "pencil") {
		if (mode === "run") return { handX: 86, handY: 100, backX: 22, backY: 96 - sin * 2 };
		return mode === "found" ? { handX: 104, handY: 58 } : { handX: 95, handY: 80 };
	}
	if (prop === "paper") return mode === "found" ? { handX: 108, handY: 40, backX: 10, backY: 64 } : { handX: 106, handY: 48 + (mode === "run" ? sin * 3 : 0) };
	return {};
}

/** 目標の姿。毎フレーム、いまの姿をここへ寄せる */
export const goalPose = (look: Look): Pose => ({ ...REST, ...base(look), ...hold(look) });

/** いまの姿を目標へ f (0〜1) だけ寄せる */
export const blend = (a: Pose, b: Pose, f: number): Pose => ({
	lensX: lerp(a.lensX, b.lensX, f),
	lensY: lerp(a.lensY, b.lensY, f),
	handX: lerp(a.handX, b.handX, f),
	handY: lerp(a.handY, b.handY, f),
	backX: lerp(a.backX, b.backX, f),
	backY: lerp(a.backY, b.backY, f),
	tilt: lerp(a.tilt, b.tilt, f),
	face: lerp(a.face, b.face, f),
	head: lerp(a.head, b.head, f),
	spread: lerp(a.spread, b.spread, f),
});

export interface Leg {
	/** 付け根の x */
	x: number;
	/** 前後の振り (度) */
	angle: number;
	/** 足を上げる高さ */
	lift: number;
}
/** 手前の脚と奥の脚。spread が 0 なら正面を向いて並び、1 なら横を向いて寄る */
export function legs({ mode, phase }: Look, spread: number): { front: Leg; back: Leg } {
	const side = clamp(spread, 0, 1);
	const swing = mode === "run" ? Math.sin(phase) * 50 : mode === "jump" ? 46 : 0;
	const other = mode === "run" ? -swing : mode === "jump" ? -38 : 0;
	const lift = (v: number) => (mode === "run" ? Math.max(0, v) * 5 : 0);
	return {
		front: { x: lerp(49, 55, side), angle: swing, lift: lift(Math.cos(phase)) },
		back: { x: lerp(71, 65, side), angle: other, lift: lift(-Math.cos(phase)) },
	};
}

/** 体が上下に弾む分。走るときは一歩ごと、見つけたときは 1 回だけ */
export function bounce({ mode, phase, t, pace }: Look): number {
	if (mode === "run") return -Math.abs(Math.cos(phase)) * 5;
	if (mode === "found") return -Math.abs(Math.sin(Math.min(t * 5 * pace, Math.PI))) * 13;
	return 0;
}
