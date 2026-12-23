// 下書きを作っているあいだ。鉛筆を持って、まだ書いていない項目の線の上を走り、走った所に線を引く。
// 文章への入れ替えは画面 (DraftLive.tsx) が届いたときにすぐ行う。ここは、線が画面から消えたことを見て次の項目へ移るだけ
import { hide } from "./follow.ts";
import { along, clamp, RUN_SPEED } from "./motion.ts";
import { bottom, type Runner } from "./runner.ts";
import type { Mark, Scene } from "./stage.ts";

export const draftScene: Scene = async (stage) => {
	let lines = stage.all("line");
	let items = stage.all("item");
	stage.onChange(() => {
		lines = stage.all("line");
		items = stage.all("item");
	});
	const drawn = new WeakSet<Mark>();
	const r = stage.enter({ size: stage.phone ? 50 : 62, prop: "pencil", speed: RUN_SPEED.writing });
	/** 次に引く線。見えている中で一番上 */
	const next = () => lines.find((x) => !drawn.has(x) && r.sees(bottom(x)));
	const isWritten = (key: string | undefined) => items.some((x) => x.dataset.ktKey === key && x.dataset.ktState === "done");

	r.look.x = -40;
	await r.until(() => next() !== undefined, "stand");
	/** 引いている線か、引き終えて待っている線 */
	let on: Mark | null = null;
	for (;;) {
		await r.nextFrame();
		if (on && !on.isConnected) {
			const key = on.dataset.ktKey;
			on = null;
			r.standOn(null);
			if (isWritten(key)) await r.found(1.1);
			continue;
		}
		const line = next();
		if (line) {
			on = line;
			drawn.add(line);
			await draw(r, line);
		} else if (on) {
			// 線を引き終えても文章が届かないあいだは、最後の線の端で待つ
			const here = on;
			await r.until(() => !here.isConnected || next() !== undefined, "stand");
		} else {
			// 次の項目はたいていすぐ始まるので、少し待ってから走り去る
			await r.until(() => next() !== undefined, "stand", 0.6);
			if (!next()) await hide(r, () => next() !== undefined);
		}
	}
};

/** 線の近い方の端から反対の端まで走り、走った所に線を引く。線が消えたら (文章が届いたら) そこでやめる */
async function draw(r: Runner, line: Mark): Promise<void> {
	const ground = bottom(line);
	const gone = () => !line.isConnected;
	if (r.isFar(ground) && !r.isOut()) await r.runOff(-1);
	const at = r.at(ground);
	if (!at) return;
	let toRight = true;
	if (r.isOut()) {
		r.place(ground, -40);
		await r.runTo(at.x0, { brake: false, stop: gone });
	} else {
		toRight = r.look.x < along(at, 0.5);
		const from = toRight ? at.x0 : at.x1;
		if (r.ground && Math.abs(from - r.look.x) > 60) await r.runTo(from, { brake: false, stop: gone });
		await r.jumpTo(ground, from);
	}
	if (gone()) return;
	line.dataset.ktFrom = toRight ? "left" : "right";
	const paint = (ratio: number) => line.style.setProperty("--drawn", `${clamp(ratio, 0, 1) * 100}%`);
	await r.runTo(toRight ? at.x1 : at.x0, {
		brake: false,
		stop: gone,
		onMove: (x) => {
			const now = r.at(ground);
			if (now) paint((toRight ? x - now.x0 : now.x1 - x) / (now.x1 - now.x0));
		},
	});
	if (!gone()) paint(1);
}
