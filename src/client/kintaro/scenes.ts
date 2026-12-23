// 走る金太郎の入り口。画面 (components/useKintaro.ts) が、使うときに import() で読む。
// 最初の読み込みに入る所から、このフォルダを静的に import しない
import { createBody } from "./body.ts";
import { createRunner } from "./runner.ts";
import { draftScene } from "./sceneDraft.ts";
import { entryScene } from "./sceneEntry.ts";
import { noticeScene } from "./sceneNotice.ts";
import { planScene } from "./scenePlan.ts";
import { readingScene } from "./sceneReading.ts";
import type { MarkName, Scene, Stage } from "./stage.ts";
import "./runner.css";

const SCENES = { plan: planScene, reading: readingScene, draft: draftScene, notice: noticeScene, entry: entryScene } satisfies Record<string, Scene>;
export type SceneName = keyof typeof SCENES;

export interface PlayOptions {
	/** 走る姿を置く層 (.kt-layer)。印は、これを囲む data-kt-stage の要素の中から探す */
	layer: HTMLElement;
	signal: AbortSignal;
	startsAway: boolean;
	hideStill: (away: boolean) => void;
}
export interface Playing {
	/** 画面を描き直した直後に呼ぶ */
	changed: () => void;
	/** 場面が終わるか、中止・失敗で終わる */
	ended: Promise<void>;
}

/** start が done を呼ぶまで待つ。start が返すのは片付けで、終わったときも中止されたときも呼ぶ */
const waitFor = (signal: AbortSignal, start: (done: () => void) => () => void): Promise<void> =>
	new Promise((ok, fail) => {
		if (signal.aborted) return fail(signal.reason);
		const abort = () => {
			cancel();
			fail(signal.reason);
		};
		const cancel = start(() => {
			signal.removeEventListener("abort", abort);
			cancel();
			ok();
		});
		signal.addEventListener("abort", abort, { once: true });
	});

export function play(name: SceneName, { layer, signal, startsAway, hideStill }: PlayOptions): Playing {
	const floor = layer.closest<HTMLElement>("[data-kt-stage]");
	if (!floor) throw new Error("動く範囲 (data-kt-stage) の中にありません");
	const find = (mark: MarkName) => [...floor.querySelectorAll<HTMLElement | SVGElement>(`[data-kt="${mark}"]`)];
	const header = document.querySelector("[data-kt-top]");
	let onChange = () => {};
	const stage: Stage = {
		signal,
		phone: matchMedia("(max-width:760px)").matches,
		startsAway,
		floor,
		one: (mark) => find(mark)[0] ?? null,
		all: find,
		enter: (opts) =>
			createRunner({
				...opts,
				stage: floor,
				body: createBody(layer),
				// 上の帯は、狭い画面では送ると一緒に流れるものもあるので、いまの位置を測る
				view: () => ({ top: Math.max(0, header?.getBoundingClientRect().bottom ?? 0) - 4, bottom: innerHeight - 4 }),
				signal,
			}),
		hideStill,
		onChange: (f) => {
			onChange = f;
		},
		sleep: (ms) =>
			waitFor(signal, (done) => {
				const id = setTimeout(done, ms);
				return () => clearTimeout(id);
			}),
		appeared: (mark) =>
			waitFor(signal, (done) => {
				// 端に触れただけでは始めず、見える所まで来てから
				const watch = new IntersectionObserver((seen) => seen.some((x) => x.isIntersecting) && done(), { rootMargin: "0px 0px -15% 0px" });
				for (const el of find(mark)) watch.observe(el);
				return () => watch.disconnect();
			}),
		clicked: (mark) =>
			waitFor(signal, (done) => {
				const els = find(mark);
				for (const el of els) el.addEventListener("click", done);
				return () => {
					for (const el of els) el.removeEventListener("click", done);
				};
			}),
	};
	return { changed: () => onChange(), ended: SCENES[name](stage) };
}
