import { test } from "node:test";
import assert from "node:assert/strict";
import { createSampleStart } from "../src/client/sampleStart.ts";

/** 読み込みを手で終わらせる偽物 */
function setup() {
	const loads: { ok: (s: string) => void; ng: () => void }[] = [];
	const got: string[] = [];
	const s = createSampleStart(() => new Promise<string>((ok, ng) => void loads.push({ ok, ng: () => ng(new Error("network")) })));
	const press = () => s.start((x) => void got.push(x), () => void got.push("失敗"));
	return { s, loads, got, press };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test("見本を読み終えたら切り替える。読めなければ失敗を伝える", async () => {
	const t = setup();
	t.press();
	t.loads[0]?.ok("見本");
	await settle();
	t.press();
	t.loads[1]?.ng();
	await settle();
	assert.deepEqual(t.got, ["見本", "失敗"]);
});

test("読み込むあいだに別の画面へ移ったら (cancel)、読み終えても見本に切り替えず、失敗も出さない", async () => {
	const t = setup();
	t.press();
	t.s.cancel();
	t.loads[0]?.ok("見本");
	t.press();
	t.s.cancel();
	t.loads[1]?.ng();
	await settle();
	assert.deepEqual(t.got, []);
});

test("続けて 2 回押しても、切り替えるのは 1 回", async () => {
	const t = setup();
	t.press();
	t.press();
	for (const l of t.loads) l.ok("見本");
	await settle();
	assert.deepEqual(t.got, ["見本"]);
});
