// 走る金太郎の場面を、画面なし・1 秒 60 コマで進める。要素は位置だけの作り物で、届いた中身は時刻を決めて差し替える
import { test } from "node:test";
import assert from "node:assert/strict";
import { PACE, RUN_SPEED } from "../src/client/kintaro/motion.ts";
import { bottom, createRunner, type Box, type Clock, type Runner, type RunnerOptions } from "../src/client/kintaro/runner.ts";
import { draftScene } from "../src/client/kintaro/sceneDraft.ts";
import { noticeScene } from "../src/client/kintaro/sceneNotice.ts";
import { planScene } from "../src/client/kintaro/scenePlan.ts";
import { readingScene } from "../src/client/kintaro/sceneReading.ts";
import type { Mark, MarkName, Scene, Stage } from "../src/client/kintaro/stage.ts";

type Rect = [left: number, top: number, width: number, height: number];
interface Fake extends Mark {
	isConnected: boolean;
	drawn: number;
}
const fake = (rect: () => Rect, dataset: DOMStringMap = {}): Fake => {
	const el: Fake = {
		isConnected: true,
		drawn: 0,
		dataset,
		style: {
			setProperty: (_, value) => {
				el.drawn = Number.parseFloat(value ?? "0");
			},
		},
		getBoundingClientRect: () => {
			const [left, top, width, height] = el.isConnected ? rect() : [0, 0, 0, 0];
			return { left, top, width, right: left + width, bottom: top + height };
		},
	};
	return el;
};

/** 時計。コマを手で進める */
function createClock() {
	let now = 0;
	let id = 0;
	const queue = new Map<number, (now: number) => void>();
	const clock: Clock = {
		request: (f) => {
			queue.set(++id, f);
			return id;
		},
		cancel: (x) => void queue.delete(x),
	};
	return {
		clock,
		queue,
		get now() {
			return now;
		},
		async tick() {
			now += 1000 / 60;
			const fs = [...queue.values()];
			queue.clear();
			for (const f of fs) f(now);
			// 動きの指示が終わってから次の指示が出るまで、Promise の順番が何回か回る
			await new Promise((ok) => setImmediate(ok));
		},
	};
}

function createWorld({ width = 1280, phone = false, view = { top: 56, bottom: 860 } } = {}) {
	const time = createClock();
	const abort = new AbortController();
	const marks = new Map<MarkName, Fake[]>();
	let onChange = () => {};
	let runner: Runner | null = null;
	const log = { away: false, removed: 0, founds: 0, peak: 0 };
	const floor: Box = fake(() => [0, 0, width, 1600]);
	const stage: Stage = {
		signal: abort.signal,
		phone,
		startsAway: false,
		floor,
		one: (name) => marks.get(name)?.[0] ?? null,
		all: (name) => [...(marks.get(name) ?? [])],
		enter: (opts: Pick<RunnerOptions, "size" | "prop" | "speed">) => {
			let was: string = "";
			let before: { x: number; y: number } | null = null;
			runner = createRunner({
				...opts,
				stage: floor,
				view: () => view,
				signal: abort.signal,
				clock: time.clock,
				body: {
					draw: ({ x, y, mode }, dt) => {
						assert.ok(Number.isFinite(x) && Number.isFinite(y));
						if (mode === "found" && was !== "found") log.founds++;
						// 端から入り直すときの、見えない所での置き直しは数えない
						const shown = (at: number) => at >= 0 && at <= width;
						if (before && dt > 0 && shown(x) && shown(before.x)) log.peak = Math.max(log.peak, Math.hypot(x - before.x, y - before.y) / dt / opts.size);
						was = mode;
						before = { x, y };
					},
					dust: () => {},
					remove: () => void log.removed++,
				},
			});
			return runner;
		},
		hideStill: (away) => {
			log.away = away;
		},
		onChange: (f) => {
			onChange = f;
		},
		sleep: () => Promise.reject(new Error("使わない")),
		appeared: () => Promise.reject(new Error("使わない")),
		clicked: () => Promise.reject(new Error("使わない")),
	};
	return {
		stage,
		time,
		abort,
		log,
		view,
		set: (name: MarkName, els: Fake[]) => {
			// 画面から消えた要素は、位置を測れなくなる
			for (const x of marks.get(name) ?? []) if (!els.includes(x)) x.isConnected = false;
			marks.set(name, els);
		},
		changed: () => onChange(),
		get r(): Runner {
			assert.ok(runner);
			return runner;
		},
		async run(sec: number, each?: () => void) {
			for (let i = 0; i < sec * 60; i++) {
				await time.tick();
				each?.();
			}
		},
	};
}
type World = ReturnType<typeof createWorld>;

/** 場面を始める。中止のほかで終わったら、試験を落とす */
function play(w: World, scene: Scene): { ended: () => boolean } {
	let ended = false;
	let error: unknown = null;
	scene(w.stage).then(
		() => (ended = true),
		(e: unknown) => {
			if (!w.abort.signal.aborted) error = e;
			ended = true;
		},
	);
	return {
		ended: () => {
			assert.equal(error, null);
			return ended;
		},
	};
}
/** 画面を離れる。コマも体も残らない */
async function leave(w: World, p: { ended: () => boolean }): Promise<void> {
	w.abort.abort();
	await w.run(0.1);
	assert.ok(p.ended());
	assert.equal(w.time.queue.size, 0);
	assert.equal(w.log.removed, 1);
}

const ROW = 76;
function planWorld(count: number, phone = false) {
	const w = createWorld(phone ? { width: 390, phone, view: { top: 88, bottom: 756 } } : {});
	const [x, width] = phone ? [28, 334] : [580, 570];
	const listTop = phone ? 520 : 440;
	const row = (i: number) => fake(() => [x, listTop + i * ROW, width, ROW]);
	let rows: Fake[] = [];
	const next = fake(() => [x, listTop + rows.length * ROW, width, 72]);
	w.set("head", [fake(() => (phone ? [28, 110, 334, 60] : [132, 110, 1016, 60]))]);
	w.set("bar", [fake(() => (phone ? [28, 300, 334, 8] : [132, 380, 400, 8]))]);
	w.set("heading", [fake(() => [x, phone ? 380 : 220, width, 26]), fake(() => [x, phone ? 460 : 350, width, 26])]);
	const show = (n: number, open = true) => {
		rows = Array.from({ length: n }, (_, i) => rows[i] ?? row(i));
		w.set("row", rows);
		w.set("next", open ? [next] : []);
		w.changed();
	};
	show(count);
	return { w, next, show, rows: () => rows, log: w.log };
}
const onRow = (w: World, el: Box) => w.r.ground?.el === el;

test("制度を選ぶ画面: 次に決まる行で待ち、決まったら行に残って「!」を出し、次の行へ移る", async () => {
	const { w, next, show, rows, log } = planWorld(0);
	const p = play(w, planScene);
	let waited = false;
	await w.run(40, () => (waited ||= onRow(w, next) && w.r.look.mode === "look"));
	assert.ok(waited);
	assert.equal(log.founds, 0);
	while (!(onRow(w, next) && w.r.look.mode === "look")) await w.run(0.1);
	show(1);
	const first = rows()[0];
	assert.ok(first && onRow(w, first), "待っていた行と一緒に下へずれない");
	await w.run(0.5);
	assert.equal(w.r.look.mode, "found");
	let moved = false;
	await w.run(8, () => (moved ||= onRow(w, next)));
	assert.ok(moved);
	assert.equal(log.founds, 1);
	assert.ok(log.peak <= 5, `一番速いところで 1 秒に背の高さの ${log.peak.toFixed(1)} 倍`);
	assert.ok(!p.ended());
	await leave(w, p);
});

test("制度を選ぶ画面: 戻ってきたときに前からある分は「!」を出さず、まとめて増えても 1 回だけ、減っても選び終えても止まらない", async () => {
	for (const phone of [false, true]) {
		const { w, next, show, log } = planWorld(2, phone);
		const p = play(w, planScene);
		await w.run(30);
		assert.equal(log.founds, 0);
		show(3);
		await w.run(20);
		const before = log.founds;
		show(4);
		await w.run(20);
		assert.ok(log.founds - before <= 1);
		// 答え直しで空に戻る。乗っていた行も消える
		const after = log.founds;
		show(0);
		let back = false;
		await w.run(40, () => (back ||= onRow(w, next)));
		assert.ok(back, "消えた行から、次に決まる行へ戻る");
		assert.equal(log.founds, after);
		show(2, false);
		const xs = new Set<number>();
		await w.run(30, () => xs.add(Math.round(w.r.look.x)));
		assert.ok(xs.size > 20, "選び終えた後も動いている");
		await leave(w, p);
	}
});

test("制度を選ぶ画面: 線が 1 本も見えていなければ画面の外で待ち、途中で見えなくなったら画面の外へ出る", async () => {
	const { w } = planWorld(0);
	const { bottom: shown } = w.view;
	w.view.bottom = 60;
	const p = play(w, planScene);
	await w.run(5);
	assert.ok(w.r.isOut());
	w.view.bottom = shown;
	await w.run(10);
	assert.ok(!w.r.isOut());
	w.view.bottom = 60;
	await w.run(20);
	assert.ok(w.r.isOut());
	w.view.bottom = shown;
	await w.run(10);
	assert.ok(!w.r.isOut());
	await leave(w, p);
});

function readingWorld(done: number) {
	const w = createWorld();
	w.set("bar", [fake(() => [130, 450, 460, 6])]);
	w.set("sheet", [fake(() => [725, 166, 507, 900])]);
	const rows = Array.from({ length: 7 }, (_, i) => fake(() => [771, 440 + i * 36, 415, 36], { ktState: i < done ? "done" : "waiting" }));
	w.set("row", rows);
	const show = (n: number) => {
		rows.forEach((x, i) => (x.dataset.ktState = i < n ? "done" : "waiting"));
		w.changed();
	};
	return { w, rows, show };
}

test("ホームページを読む画面: 読み取れるまでは棒と書類の上だけを走り、読み取れた行に下りて「!」を出す", async () => {
	const { w, rows, show } = readingWorld(0);
	const p = play(w, readingScene);
	const isRow = () => rows.some((x) => onRow(w, x));
	await w.run(40, () => assert.ok(!isRow()));
	show(1);
	let down = false;
	await w.run(20, () => (down ||= rows[0] !== undefined && onRow(w, rows[0]) && w.r.look.mode === "found"));
	assert.ok(down);
	// 一度に全部届いても、答え直しで空に戻っても止まらない
	show(7);
	await w.run(15);
	const founds = w.log.founds;
	show(0);
	await w.run(25);
	assert.ok(!isRow());
	assert.equal(w.log.founds, founds);
	await leave(w, p);
});

test("ホームページを読む画面: 途中で戻ってきたら、前からある分の「!」を出さず、次の行で待つ", async () => {
	const { w, rows, show } = readingWorld(3);
	const p = play(w, readingScene);
	let waited = false;
	await w.run(30, () => (waited ||= rows[3] !== undefined && onRow(w, rows[3])));
	assert.ok(waited);
	assert.equal(w.log.founds, 0);
	show(4);
	await leave(w, p);
});

function draftWorld() {
	const w = createWorld({ width: 700 });
	/** 項目を並べる。文章になった項目は高くなり、下の項目を押し下げる */
	const show = (items: { key: string; lines: Fake[] | null }[]) => {
		w.set("item", items.map(({ key, lines }) => fake(() => [60, 0, 580, 100], { ktKey: key, ktState: lines ? "waiting" : "done" })));
		w.set("line", items.flatMap((x) => x.lines ?? []));
		w.changed();
	};
	const lines = (key: string, top: number, n: number) => Array.from({ length: n }, (_, i) => fake(() => [60, top + i * 29, i === n - 1 && n > 1 ? 270 : 550, 7], { ktKey: key }));
	return { w, show, lines };
}

test("下書きの画面: 走った所に線が引かれ、引き終えたら最後の線で待ち、届いたら次の項目へ移る", async () => {
	const { w, show, lines } = draftWorld();
	const title = lines("title", 200, 1);
	const summary = lines("summary", 300, 4);
	show([{ key: "title", lines: title }, { key: "summary", lines: summary }]);
	const p = play(w, draftScene);
	await w.run(60);
	assert.deepEqual([...title, ...summary].map((x) => x.drawn), [100, 100, 100, 100, 100]);
	assert.deepEqual(new Set([...title, ...summary].map((x) => x.dataset.ktFrom)), new Set(["left", "right"]));
	const last = summary.at(-1);
	assert.ok(last && onRow(w, last) && w.r.look.mode === "stand");
	assert.equal(w.log.founds, 0);
	// 待っている間に届き、次の項目が遠くに出る
	const overview = lines("overview", 700, 4);
	show([{ key: "title", lines: null }, { key: "summary", lines: null }, { key: "overview", lines: overview }]);
	await w.run(12);
	assert.equal(w.log.founds, 1);
	assert.ok(overview.some((x) => x.drawn > 0));
	// 引いている途中で届いても、すぐに次へ
	assert.ok(overview.some((x) => x.drawn < 100));
	const issue = lines("issue", 760, 4);
	show([{ key: "overview", lines: null }, { key: "issue", lines: issue }]);
	await w.run(0.2);
	assert.equal(w.r.look.mode, "found");
	await w.run(12);
	assert.ok(issue.some((x) => x.drawn > 0));
	assert.ok(w.log.peak <= 5, `一番速いところで 1 秒に背の高さの ${w.log.peak.toFixed(1)} 倍`);
	// 全部届いて、引く線が無くなったら走り去る
	show([{ key: "issue", lines: null }]);
	await w.run(15);
	assert.ok(w.r.isOut());
	// 答え直しで線が戻ったら、また引きに来る
	const again = lines("title", 200, 1);
	show([{ key: "title", lines: again }]);
	await w.run(10);
	assert.equal(again[0]?.drawn, 100);
	await leave(w, p);
});

test("下書きの画面: 答え直しで線が消えただけなら「!」を出さない", async () => {
	const { w, show, lines } = draftWorld();
	const issue = lines("issue", 300, 4);
	show([{ key: "issue", lines: issue }]);
	const p = play(w, draftScene);
	await w.run(6);
	const title = lines("title", 200, 1);
	show([{ key: "title", lines: title }]);
	await w.run(12);
	assert.equal(w.log.founds, 0);
	assert.equal(title[0]?.drawn, 100);
	await leave(w, p);
});

test("下書きができた知らせ: 左に空きがあれば左から、無ければ右から走ってきて、止まった絵に替わって消える", async () => {
	for (const { width, left } of [{ width: 1280, left: 640 }, { width: 390, left: 12 }]) {
		const w = createWorld({ width, phone: width < 761 });
		w.set("still", [fake(() => [left, 12, 35, 36])]);
		w.log.away = true;
		const p = play(w, noticeScene);
		await w.run(1);
		assert.equal(w.r.look.dir, left > 120 ? 1 : -1);
		assert.ok(w.log.away);
		await w.run(12);
		assert.ok(p.ended());
		assert.ok(!w.log.away);
		assert.equal(w.r.look.size, 35);
		assert.equal(w.log.removed, 1);
		assert.equal(w.time.queue.size, 0);
	}
});

// 「早くて煩わしい」の再発防止。pace を掛ける所を間違えると、走りまで一緒に変わる
test("走りの速さは pace に左右されず、飛び移りは pace の分だけゆっくりになる", async () => {
	const measure = async (pace: number) => {
		const time = createClock();
		const abort = new AbortController();
		const near = fake(() => [0, 300, 1000, 10]);
		const far = fake(() => [0, 420, 1000, 10]);
		const r = createRunner({ stage: fake(() => [0, 0, 1000, 1000]), body: { draw: () => {}, dust: () => {}, remove: () => {} }, view: () => ({ top: 0, bottom: 900 }), signal: abort.signal, size: 80, speed: RUN_SPEED.normal, pace, clock: time.clock });
		r.place(bottom(near), 0);
		const during = async (act: Promise<void>) => {
			const from = time.now;
			let done = false;
			void act.then(() => (done = true));
			while (!done) await time.tick();
			return (time.now - from) / 1000;
		};
		const run = await during(r.runTo(800));
		const jump = await during(r.jumpTo(bottom(far), 780));
		abort.abort();
		return { run, jump };
	};
	const [slow, normal] = [await measure(PACE / 2), await measure(PACE)];
	assert.ok(Math.abs(slow.run - normal.run) < 0.05);
	assert.ok(slow.jump > normal.jump * 1.8);
	// 800px を 1 秒に 168px (80 × 2.1) より速くは走らない
	assert.ok(normal.run >= 800 / 168);
});
