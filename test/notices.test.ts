import { test } from "node:test";
import assert from "node:assert/strict";
import { noticesFor, noticeSummary, type JobStatus } from "../src/client/notices.ts";

const job = (x: Partial<JobStatus>): JobStatus => ({ kind: "rank", sample: false, programId: null, state: "running", startedAt: 0, held: false, asks: false, ...x });
const seen = (x: Partial<JobStatus>, route: Parameters<typeof noticesFor>[1]) => noticesFor([job(x)], route, false).length === 0;

test("その処理の画面では出さず、ほかの画面では出す", () => {
	assert.ok(seen({ kind: "rank" }, { name: "plan" }));
	assert.ok(!seen({ kind: "rank" }, { name: "main" }));
	assert.ok(seen({ kind: "draft", programId: "a" }, { name: "draft", id: "a" }));
	assert.ok(!seen({ kind: "draft", programId: "a" }, { name: "draft", id: "b" }));
	assert.ok(!seen({ kind: "draft", programId: "a" }, { name: "detail", id: "a" }));
	// ホームページの読み取りは、途中と失敗は入口、終わったら団体の情報
	assert.ok(seen({ kind: "hp" }, { name: "main" }));
	assert.ok(seen({ kind: "hp", state: "failed" }, { name: "main" }));
	assert.ok(!seen({ kind: "hp", state: "done" }, { name: "main" }));
	assert.ok(seen({ kind: "hp", state: "done" }, { name: "profile" }));
	assert.ok(!seen({ kind: "hp", state: "done", held: true }, { name: "profile" }));
	// 使っていない結果は入口でも出す。置き換えてよいかを聞くものは、入口では画面の中で聞くので出さない
	assert.ok(!seen({ kind: "hp", state: "done", held: true }, { name: "main" }));
	assert.ok(seen({ kind: "hp", state: "done", held: true, asks: true }, { name: "main" }));
	assert.ok(!seen({ kind: "hp", state: "done", held: true, asks: true }, { name: "profile" }));
});

test("見本を試しているあいだは見本の処理だけを出す (読み取りは出す)", () => {
	const jobs = [job({}), job({ sample: true, state: "done" }), job({ kind: "hp" })];
	assert.deepEqual(noticesFor(jobs, { name: "search" }, true).map((n) => n.text), ["おすすめの制度を選びました", "ホームページを読み取っています"]);
	assert.deepEqual(noticesFor(jobs, { name: "search" }, false).map((n) => n.text), ["おすすめの制度を選んでいます", "ホームページを読み取っています"]);
});

test("まとめた文は、0 件のものを省く", () => {
	assert.equal(noticeSummary([{ state: "running" }, { state: "done" }]), "進行中 1件、完了 1件");
	assert.equal(noticeSummary([{ state: "done" }, { state: "failed" }, { state: "done" }]), "完了 2件、失敗 1件");
});
