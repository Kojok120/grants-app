// ホームページを読んでいるあいだ。ページを読む間は進み具合の棒と書類の上を走り、団体の情報が読み取れたら、その行に下りる
import { follow, stroll, visit } from "./follow.ts";
import { bottom, top, type Line } from "./runner.ts";
import { need, type Mark, type Scene } from "./stage.ts";

/** 団体の情報の行で立つ所。値の文字の右 */
const ROW_AT = 0.94;

export const readingScene: Scene = async (stage) => {
	const bar = top(need(stage, "bar"));
	const edge = top(need(stage, "sheet"));
	const isDone = (x: Mark) => x.dataset.ktState === "done";
	let rows = stage.all("row");
	stage.onChange(() => {
		rows = stage.all("row");
	});
	const count = () => rows.filter(isDone).length;
	const lines = (): Line[] => [edge, { ...bar, from: 0.55 }];

	const r = stage.enter({ size: stage.phone ? 58 : 74 });
	r.place(bar, -50);
	const already = count() > 0;
	const news = () => count() > 0;
	await r.until(() => [bar, edge].some(r.sees) || rows.some((x) => r.sees(bottom(x))), "stand");
	stage.hideStill(true);
	if (!already) {
		await visit(r, bar, 0.74, 1.6, news);
		await visit(r, edge, 0.3, 1.4, news);
		await visit(r, edge, 0.84, 1.6, news);
		while (!news()) await stroll(r, lines, news);
		const row = rows.filter(isDone).at(-1);
		if (row && r.sees(bottom(row))) {
			await r.travel(bottom(row), ROW_AT);
			await r.found(1);
		}
	}
	await follow(r, {
		count,
		next: () => {
			// 答え直しで何も読み取れていない状態に戻ったら、また棒と書類の上を回る
			const row = count() > 0 ? rows.find((x) => !isDone(x)) : undefined;
			return row ? { line: bottom(row), at: ROW_AT, decided: () => isDone(row) } : null;
		},
		lines,
	});
};
