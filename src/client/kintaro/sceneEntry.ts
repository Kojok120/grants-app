// 入口。ページを開いたときに 1 回だけ走ってきて、書類の裏へ飛び込み、書類の上から顔を出す。押すと、出てきてひと回りして戻る。
// 走る層は書類より奥に置いてある (MainExample.tsx) ので、書類の上の端より下は隠れて見える
import { along } from "./motion.ts";
import { top, type Runner } from "./runner.ts";
import { need, type Scene } from "./stage.ts";

export const entryScene: Scene = async (stage) => {
	const { phone } = stage;
	const sheet = need(stage, "sheet");
	const peek = need(stage, "still");
	const edge = top(sheet);
	const enter = () => stage.enter({ size: phone ? 62 : 84 });

	/** 顔を出す所の x */
	const home = (r: Runner) => {
		const at = r.at(top(peek));
		return at ? along(at, 0.46) : r.look.x;
	};
	/** 書類の裏へ飛び込んで、顔を出した絵に替わる */
	const dive = async (r: Runner) => {
		await r.jumpTo(top(sheet, { lift: phone ? -90 : -120 }), home(r));
		r.remove();
		stage.hideStill(false);
		await stage.sleep(500);
	};

	if (stage.startsAway) {
		// スマホの幅では、書類は下に送らないと見えない
		await stage.appeared("sheet");
		await stage.sleep(700);
		const r = enter();
		r.place(edge, -50);
		const at = r.at(edge);
		if (at) await r.runTo(along(at, 0.34));
		await r.until(() => false, "look", 1.6);
		await r.runTo(home(r) - 70, { brake: false });
		await dive(r);
	}
	for (;;) {
		await stage.clicked("still");
		stage.hideStill(true);
		await stage.sleep(230);
		const r = enter();
		r.place(top(sheet, { lift: -90 }), home(r));
		await r.jumpTo(edge, home(r) - 40);
		const at = r.at(edge);
		if (at) {
			await r.runTo(at.x0 + 24);
			await r.until(() => false, "look", 1.4);
			await r.runTo(at.x1 - 20);
			await r.found(0.9);
		}
		await r.runTo(home(r) + 60, { brake: false });
		await dive(r);
	}
};
