import { test } from "node:test";
import assert from "node:assert/strict";
import { entrySide, hop, isInView, isOut, jumpPoint, LEAVE_RATE, nearby, PACE, planJump, RUN_SPEED, runStep, runTop, type Point } from "../src/client/kintaro/motion.ts";
import { bounce, goalPose, legs, type Look } from "../src/client/kintaro/pose.ts";
import { newDrafts, type JobStatus } from "../src/client/notices.ts";

const DT = 1 / 60;
/** 飛んでいるあいだの、一番速いとき (px/秒) */
function peakOf(from: Point, to: Point, size: number, low = false): number {
	const jump = planJump(from, to, size, PACE, low);
	const steps = Math.ceil(jump.time / DT);
	let peak = 0;
	for (let i = 1; i <= steps; i++) {
		const a = jumpPoint(jump, to.y, (i - 1) / steps);
		const b = jumpPoint(jump, to.y, i / steps);
		peak = Math.max(peak, Math.hypot(b.x - a.x, b.y - a.y) / (jump.time / steps));
	}
	return peak;
}

// 作者が「早くて煩わしい」と感じて直した所。速さを変えるときは、作者に見せてから、この値も変える
test("速さの上限: 走りも飛び移りも、決めた速さを超えない", () => {
	assert.deepEqual(RUN_SPEED, { normal: 2.1, writing: 2.3, notice: 3.4, noticePhone: 2.4 });
	assert.equal(PACE, 0.66);
	for (const speed of Object.values(RUN_SPEED)) {
		const top = runTop(80, speed, LEAVE_RATE);
		let v = 0;
		for (let left = 2000; left > 0.5; ) {
			const s = runStep({ v, top, left, brake: false }, DT);
			v = s.v;
			left -= s.move;
			assert.ok(s.move / DT <= 80 * speed * 1.15 + 1e-6);
		}
	}
	// 飛ぶのは背の高さの 3.6 倍の高さまで (それより遠ければ走って回る)。1 秒に、背の高さの 5 倍まで
	for (const size of [50, 62, 80]) {
		for (const dy of [-3.6, -2, -0.5, 0, 0.5, 2, 3.6]) {
			for (const dx of [0, 40, 100]) {
				const peak = peakOf({ x: 0, y: 1000 }, { x: dx, y: 1000 + dy * size }, size);
				assert.ok(peak <= size * 5, `size ${size} dy ${dy} dx ${dx}: ${Math.round(peak)}px/秒`);
			}
		}
	}
});

test("走り: 着く前に速さを落とし、行き過ぎない", () => {
	const top = runTop(80, RUN_SPEED.normal);
	assert.ok(runStep({ v: top, top, left: 20, brake: true }, DT).v < top);
	assert.equal(runStep({ v: top, top, left: 20, brake: false }, DT).v, top);
	assert.equal(runStep({ v: top, top, left: 1, brake: false }, DT).move, 1);
	// 落としても止まってしまわない
	assert.ok(runStep({ v: top, top, left: 0.6, brake: true }, DT).v >= top * 0.3);
});

test("飛び移り: 踏み切った所から着く線まで、両方より上を通る", () => {
	for (const toY of [100, 260, 300, 420]) {
		const jump = planJump({ x: 10, y: 260 }, { x: 90, y: toY }, 80, PACE);
		assert.ok(jump.time >= 0.72 / PACE && jump.time <= 1.7 / PACE);
		const near = (a: Point, b: Point) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6);
		near(jumpPoint(jump, toY, 0), { x: 10, y: 260 });
		near(jumpPoint(jump, toY, 1), { x: 90, y: toY });
		const ys = Array.from({ length: 101 }, (_, i) => jumpPoint(jump, toY, i / 100).y);
		assert.ok(Math.min(...ys) < Math.min(260, toY) - 20);
	}
	assert.ok(planJump({ x: 0, y: 60 }, { x: 40, y: 50 }, 50, PACE, true).rise < planJump({ x: 0, y: 60 }, { x: 40, y: 50 }, 50, PACE).rise);
});

test("飛び移り: 飛んでいるあいだに着く線が大きく動いても、位置が数でなくならない", () => {
	const jump = planJump({ x: 0, y: 500 }, { x: 50, y: 560 }, 80, PACE);
	for (const toY of [-400, 0, 499, 500, 2000]) {
		for (const t of [0, 0.3, 0.5, 0.9, 1]) assert.ok(Number.isFinite(jumpPoint(jump, toY, t).y));
		assert.ok(Math.abs(jumpPoint(jump, toY, 1).y - toY) < 1e-6);
	}
});

test("踏み切る所と着く所は、それぞれの線の中に収まる", () => {
	const here = { x0: 0, x1: 300, y: 100 };
	const to = { x0: 400, x1: 700, y: 180 };
	const { off, land } = hop({ x: 50, y: 100 }, here, to, 600);
	assert.ok(off >= here.x0 && off <= here.x1);
	assert.ok(land >= to.x0 && land <= to.x1);
	// どの線にも乗っていなければ、その場から飛ぶ
	assert.equal(hop({ x: 50, y: 100 }, null, to, 600).off, 50);
});

test("見えている線の判定: 頭が上の帯に隠れる線・画面の下の線・短い線を外す", () => {
	const view = { top: 56, bottom: 800 };
	assert.ok(isInView(200, 500, 80, view));
	assert.ok(!isInView(130, 500, 80, view));
	assert.ok(!isInView(801, 500, 80, view));
	assert.ok(!isInView(200, 60, 80, view));
});

test("次に回る線: 近い順に 3 本まで。背の高さの 3 倍より遠い線は選ばない", () => {
	const line = (name: string, y: number, x0 = 0, x1 = 500) => ({ name, span: { x0, x1, y } });
	const lines = [line("遠い", 700), line("下", 260), line("上", 150), line("横", 200, 600, 900), line("すぐ下", 210)];
	assert.deepEqual(nearby(lines, { x: 480, y: 200 }, 80).map((x) => x.name), ["すぐ下", "上", "下"]);
	assert.deepEqual(nearby([line("遠い", 700)], { x: 0, y: 200 }, 80), []);
	assert.deepEqual([isOut(-60, 1000), isOut(500, 1000), isOut(1090, 1000)], [true, false, true]);
	assert.deepEqual([entrySide({ x0: 60, x1: 500, y: 0 }, 1000), entrySide({ x0: 500, x1: 950, y: 0 }, 1000)], [-1, 1]);
});

test("姿: 持ち物で持ち方が変わり、脚は走るときだけ互い違いに振る", () => {
	const look = (x: Partial<Look>): Look => ({ x: 0, y: 0, dir: 1, size: 80, mode: "stand", prop: "lens", phase: 1, t: 0, rising: false, squash: 0, pace: PACE, ...x });
	assert.notEqual(goalPose(look({ mode: "run" })).handX, goalPose(look({ mode: "run", prop: "pencil" })).handX);
	const run = legs(look({ mode: "run" }), 1);
	assert.equal(run.front.angle, -run.back.angle);
	assert.equal(legs(look({}), 0).front.angle, 0);
	assert.equal(bounce(look({ mode: "found", t: 9 })) + 0, bounce(look({ mode: "found", t: 99 })) + 0);
});

test("できた下書きの知らせ: 新しく届いた 1 回だけを知らせ、作り直したものはまた知らせる", () => {
	const job = (state: JobStatus["state"], x: Partial<JobStatus> = {}): JobStatus => ({ kind: "draft", sample: false, programId: "a", state, startedAt: 0, held: false, asks: false, ...x });
	const ids = (jobs: readonly JobStatus[]) => jobs.map((j) => j.programId);
	const first = newDrafts([job("done"), job("running", { programId: "b" }), job("done", { kind: "rank", programId: null })], new Set());
	assert.deepEqual(ids(first.fresh), ["a"]);
	// 画面を移って、もう一度比べても出ない
	const again = newDrafts([job("done")], first.next);
	assert.deepEqual(again.fresh, []);
	const more = newDrafts([job("done"), job("done", { programId: "b" }), job("done", { sample: true })], again.next);
	assert.deepEqual(more.fresh.map((j) => [j.programId, j.sample]), [["b", false], ["a", true]]);
	const redo = newDrafts([job("running")], more.next);
	assert.deepEqual(ids(newDrafts([job("done")], redo.next).fresh), ["a"]);
});
