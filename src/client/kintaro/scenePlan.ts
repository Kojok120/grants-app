// おすすめの制度を選んでいるあいだ。次に決まる行で待ち、制度が決まると、その行で「!」と知らせて次の行へ移る
import { follow } from "./follow.ts";
import { along } from "./motion.ts";
import { bottom, top, type Line } from "./runner.ts";
import { need, type Mark, type Scene } from "./stage.ts";

export const planScene: Scene = async (stage) => {
	const { phone } = stage;
	const head = bottom(need(stage, "head"), { lift: phone ? 0 : 6 });
	const bar = need(stage, "bar");
	const [filter, choosing] = stage.all("heading");
	let rows: Mark[] = stage.all("row");
	let next = stage.one("next");

	const r = stage.enter({ size: phone ? 58 : 80 });
	stage.onChange(() => {
		const before = { rows, next };
		rows = stage.all("row");
		next = stage.one("next");
		// 決まった制度は、待っていた行のすぐ上に入る。待っていた行と一緒に下へずれず、決まった行に残る
		const decided = rows[before.rows.length];
		if (decided && before.next && r.ground?.el === before.next) r.standOn(bottom(decided));
	});

	// 立ち止まってよいのは、見出しや棒の右側 (文字の少ない所) だけ。決まった制度の行には止まらない
	const lines = (): Line[] => [
		...(phone ? [] : [{ ...head, from: 0.45 }]),
		top(bar, { from: 0.55 }),
		...(filter ? [bottom(filter, { from: 0.4 })] : []),
		...(choosing ? [bottom(choosing, { from: 0.6 })] : []),
	];
	const nextLine = () => next && bottom(next);
	const start = phone ? top(bar) : head;
	r.place(start, -60);
	await r.until(() => [start, ...lines(), nextLine()].some((x) => x !== null && r.sees(x)), "stand");
	if (r.sees(start)) {
		await r.runTo(along({ x0: 0, x1: r.width(), y: 0 }, phone ? 0.74 : 0.46));
		await r.until(() => false, "look", 1.8);
	}
	await follow(r, {
		count: () => rows.length,
		next: () => {
			const line = nextLine();
			return line && { line, at: phone ? 0.8 : 0.72, decided: () => rows.some((x) => x === r.ground?.el) };
		},
		lines,
	});
};
