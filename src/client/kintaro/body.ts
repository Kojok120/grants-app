// 走る金太郎の体。1 枚の SVG を作り、毎フレーム、姿 (pose.ts) に合わせて部品を動かす。
// 止まった絵 (components/Kintaro.tsx) と同じ体で、走るために脚・腕・顔・持ち物を別々に動かせる形にしてある。
// 頭には白い縁があるので、紺の地の上も通れる
import { BIB, BIB_TOP, BROWS, CHEEK, CREAM, FACE, HAIR, HAPPY_EYES, INK, KIN, MOUTH, PENCIL, RED, RED_DARK, SKIN, SMILE, TEXT_LINE, TUFT } from "../components/kintaroShapes.ts";
import { approach, BODY } from "./motion.ts";
import { blend, bounce, goalPose, legs, REST, type Leg, type Look, type Pose } from "./pose.ts";

/** 体を描く部品。動き (runner.ts) からはこれだけを使う */
export interface Body {
	draw(look: Look, dt: number): void;
	/** 足もとの土けむり。behind は走りの後ろ、around は着地の両側 */
	dust(look: Look, where: "behind" | "around"): void;
	remove(): void;
}

/** 奥の脚 */
const SKIN_BACK = "#E9A97F";
/** 絵の枠 (目盛り)。飛ぶ・掲げる姿がはみ出さない広さ。足もとは FEET の位置 */
const FRAME = { x: -30, y: -46, width: 180, height: 182 };
const FEET = { x: 60, y: 133 };

const line = (d: string, color: string, width: number) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** 後から d を入れる線 (腕・脚・虫めがねの柄) */
const limb = (name: string, color: string, width: number) => `<path data-p="${name}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const pair = (draw: (x: number) => string) => draw(47) + draw(73);

const EYES = `<g data-p="eyes">${pair((x) => `<circle cx="${x}" cy="52" r="6.6" fill="#fff"/>`)}<g data-p="pupils">${pair((x) => `<circle cx="${x}" cy="52.5" r="3.5" fill="${INK}"/>`)}</g></g><g data-p="happy">${line(HAPPY_EYES, INK, 3.2)}</g>`;
const CHEEKS = [38, 82].map((x) => `<ellipse cx="${x}" cy="63" rx="5.6" ry="4.4" fill="${CHEEK}"/>`).join("");
const MOUTHS = `<path data-p="smile" d="${SMILE}" fill="${MOUTH}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><circle data-p="round" cx="60" cy="67" r="3" fill="${MOUTH}" stroke="${INK}" stroke-width="1.6"/>`;
const HEAD = `<g data-p="head"><path d="${HAIR}" fill="${INK}" stroke="#fff" stroke-width="5" stroke-linejoin="round" paint-order="stroke"/><path d="${FACE}" fill="${SKIN}"/><g data-p="tuft">${line(TUFT, INK, 3.4)}</g><g data-p="face">${line(BROWS, INK, 4.2)}${EYES}${CHEEKS}${MOUTHS}</g></g>`;
const CHEST = `<rect x="38" y="74" width="44" height="46" rx="18" fill="${SKIN}"/><path d="${BIB}" fill="${RED}"/>${line(BIB_TOP, RED_DARK, 4)}<g transform="translate(48 86)">${line(KIN, CREAM, 2.5)}</g>`;

const LENS = `<g data-p="lens">${limb("grip", INK, 6.5)}<g data-p="glass"><circle r="14.5" fill="#DCEBFF" fill-opacity=".86" stroke="${INK}" stroke-width="4"/>${line("M-8 -3a8.5 8.5 0 0 1 6 -6", "#fff", 3)}<g data-p="bigEye"><circle r="9.5" fill="#fff"/><circle data-p="bigPupil" r="5.2" fill="${INK}"/></g></g></g>`;
const PEN = `<g data-p="pencil"><path d="M-7 -32L0 -46L7 -32z" fill="${PENCIL.wood}"/><path d="M-2.4 -40.8L0 -46L2.4 -40.8z" fill="${INK}"/><rect x="-7" y="-32" width="14" height="66" fill="${PENCIL.body}"/><path d="M-2.3 -32v66M2.3 -32v66" stroke="${PENCIL.stripe}" stroke-width="1.4"/><rect x="-7" y="34" width="14" height="5" fill="${PENCIL.metal}"/><rect x="-7" y="39" width="14" height="8" rx="3" fill="${PENCIL.rubber}"/></g>`;
const PAPER = `<g data-p="paper"><rect x="-18" y="-46" width="36" height="46" rx="2" fill="#fff" stroke="${INK}" stroke-width="2.6"/>${line("M-11 -35h22M-11 -27h22M-11 -19h14", TEXT_LINE, 2.6)}</g>`;

const RIG = `<svg aria-hidden="true" viewBox="${FRAME.x} ${FRAME.y} ${FRAME.width} ${FRAME.height}"><g data-p="all">${limb("legBack", SKIN_BACK, 13)}${limb("legFront", SKIN, 13)}<g data-p="torso">${limb("armBack", SKIN, 11)}${CHEST}${HEAD}${LENS}${PEN}${PAPER}${limb("armFront", SKIN, 11)}</g></g></svg><b class="rk-bang">!</b>`;

/** 走るときに後ろへ引きずる鉛筆の先が、足もとの線に付く位置 */
const DRAG = { x: -46, y: -2, turn: -122 };

export function createBody(layer: HTMLElement): Body {
	const el = document.createElement("div");
	el.className = "rk";
	el.innerHTML = RIG;
	layer.appendChild(el);
	const part = (name: string): SVGElement => {
		const found = el.querySelector<SVGElement>(`[data-p="${name}"]`);
		if (!found) throw new Error(`キャラクターの部品がありません: ${name}`);
		return found;
	};
	const p = {
		all: part("all"),
		torso: part("torso"),
		head: part("head"),
		face: part("face"),
		tuft: part("tuft"),
		eyes: part("eyes"),
		pupils: part("pupils"),
		happy: part("happy"),
		smile: part("smile"),
		round: part("round"),
		legBack: part("legBack"),
		legFront: part("legFront"),
		armBack: part("armBack"),
		armFront: part("armFront"),
		lens: part("lens"),
		grip: part("grip"),
		glass: part("glass"),
		bigEye: part("bigEye"),
		bigPupil: part("bigPupil"),
		pencil: part("pencil"),
		paper: part("paper"),
	};
	const show = (x: SVGElement, on: boolean) => {
		x.style.display = on ? "" : "none";
	};
	const move = (x: SVGElement, transform: string) => x.setAttribute("transform", transform);
	const bang = el.querySelector<HTMLElement>(".rk-bang");
	const dusts = new Set<HTMLElement>();

	let size = 0;
	let pose: Pose = REST;
	/** 次のまばたきまでの秒 */
	let blink = 1.5;

	const resize = (to: number) => {
		if (to === size) return;
		size = to;
		const k = to / BODY;
		el.style.width = `${FRAME.width * k}px`;
		el.style.height = `${FRAME.height * k}px`;
		if (bang) bang.style.fontSize = `${46 * k}px`;
	};

	const drawLegs = (look: Look) => {
		const d = ({ x, angle, lift }: Leg) => {
			const r = (angle * Math.PI) / 180;
			return `M${x} 111l${Math.sin(r) * 15} ${Math.cos(r) * 15 - lift}`;
		};
		const { front, back } = legs(look, pose.spread);
		p.legFront.setAttribute("d", d(front));
		p.legBack.setAttribute("d", d(back));
		// 正面を向くと 2 本が並ぶので、同じ色に戻す
		p.legBack.setAttribute("stroke", pose.spread > 0.4 ? SKIN_BACK : SKIN);
	};

	const drawProp = (look: Look, bob: number) => {
		const { handX, handY, lensX, lensY } = pose;
		const running = look.mode === "run";
		show(p.lens, look.prop === "lens");
		show(p.pencil, look.prop === "pencil");
		show(p.paper, look.prop === "paper");
		if (look.prop === "lens") {
			const dx = handX - lensX;
			const dy = handY - lensY;
			const d = Math.hypot(dx, dy) || 1;
			p.grip.setAttribute("d", `M${lensX + (dx / d) * 16} ${lensY + (dy / d) * 16}L${handX} ${handY}`);
			move(p.glass, `translate(${lensX} ${lensY})`);
			// 目の前にかざしたときだけ、レンズに大きな目が映る
			show(p.bigEye, Math.hypot(lensX - 74 - pose.face, lensY - 52) < 16);
			move(p.bigPupil, `translate(${Math.sin(look.t * 2.1) * 2.6} ${Math.cos(look.t * 1.7) * 1.6})`);
		}
		if (look.prop === "pencil") move(p.pencil, running ? `translate(${handX + DRAG.x} ${handY + DRAG.y - bob}) rotate(${DRAG.turn})` : `translate(${handX + 8} ${handY - 18}) rotate(28)`);
		if (look.prop === "paper") move(p.paper, `translate(${handX + 2} ${handY + 4}) rotate(${10 + (running ? Math.sin(look.phase) * 6 : 0)})`);
	};

	const drawFace = ({ mode }: Look, dt: number) => {
		const happy = mode === "found";
		blink -= dt;
		if (blink < 0) blink = 1.6 + Math.random() * 2.6;
		show(p.eyes, !happy);
		show(p.happy, happy);
		move(p.eyes, blink < 0.11 ? "translate(0 48) scale(1 .08)" : "");
		move(p.pupils, `translate(${mode === "run" || mode === "jump" ? 2.2 : 0} 0)`);
		show(p.round, mode === "look");
		show(p.smile, mode !== "look");
		if (bang) {
			bang.style.opacity = happy ? "1" : "0";
			bang.style.transform = `translate(-50%,${happy ? 0 : 10}px) scale(${happy ? 1 : 0.4})`;
		}
	};

	return {
		draw(look, dt) {
			resize(look.size);
			pose = blend(pose, goalPose(look), approach(11, dt));
			const { mode, phase, dir } = look;
			const running = mode === "run";
			const bob = bounce(look);
			const flat = Math.sin(look.squash * Math.PI) * 0.13;
			drawLegs(look);
			// 走りの弾みは胴だけに、見つけたときの弾みは全身に付ける
			move(p.all, `translate(${FEET.x} ${FEET.y}) scale(${dir * (1 + flat)} ${1 - flat}) translate(${-FEET.x} ${-FEET.y + (mode === "found" ? bob : 0)})`);
			move(p.torso, `translate(0 ${running ? bob : 0}) rotate(${pose.tilt} 60 116)`);
			move(p.head, `rotate(${pose.head} 60 78)`);
			move(p.face, `translate(${pose.face} 0)`);
			move(p.tuft, `rotate(${-pose.tilt * 1.6 + (running ? Math.sin(phase * 2) * 8 : 0)} 60 9)`);
			p.armFront.setAttribute("d", `M78 90Q${(78 + pose.handX) / 2 + 3} ${(90 + pose.handY) / 2 + 9} ${pose.handX} ${pose.handY}`);
			p.armBack.setAttribute("d", `M42 88Q${(42 + pose.backX) / 2 - 5} ${(88 + pose.backY) / 2 + 4} ${pose.backX} ${pose.backY}`);
			drawProp(look, running ? bob : 0);
			drawFace(look, dt);
			const k = look.size / BODY;
			el.style.transform = `translate3d(${look.x - (FEET.x - FRAME.x) * k}px,${look.y - (FEET.y - FRAME.y) * k}px,0)`;
		},
		dust({ x, y, dir, size: s }, where) {
			const k = s / BODY;
			const behind = where === "behind";
			const r = (5 + Math.random() * 6) * k * 1.3;
			const d = document.createElement("i");
			d.className = "rk-dust";
			d.style.left = `${x - (behind ? dir * 16 * k : 0) + (Math.random() - 0.5) * 30 * k}px`;
			d.style.top = `${y - r}px`;
			d.style.width = d.style.height = `${r * 2}px`;
			d.style.setProperty("--dx", `${-dir * (10 + Math.random() * 18) + (behind ? 0 : (Math.random() - 0.5) * 50)}px`);
			dusts.add(d);
			layer.appendChild(d);
			d.addEventListener("animationend", () => {
				dusts.delete(d);
				d.remove();
			});
		},
		remove() {
			el.remove();
			for (const d of dusts) d.remove();
			dusts.clear();
		},
	};
}
