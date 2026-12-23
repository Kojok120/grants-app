import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiCallError, type CallErrorCode, type CallOptions } from "../src/client/api.ts";
import { createRunner, type CallState } from "../src/client/call.ts";
import { draftErrorText, errorText, hpErrorText, rankErrorText } from "../src/client/callErrors.ts";
import { API_ERRORS } from "../src/shared/api.ts";

/** 呼び出しを手で終わらせる偽物の API */
function setup() {
	const calls: { req: string; opts: CallOptions<string[]>; ok: (r: string) => void; ng: (e: unknown) => void }[] = [];
	const states: CallState<string[]>[] = [];
	const results: string[] = [];
	const runner = createRunner<string, string, string[]>(
		(req, opts) => new Promise((ok, ng) => void calls.push({ req, opts, ok, ng })),
		(s) => void states.push(s),
		(res, req) => void results.push(`${req}→${res}`),
	);
	return { runner, calls, states, results, last: () => states.at(-1) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test("二重に始めても呼び出しは 1 回。結果は 1 回だけ渡り、終わればまた始められる", async () => {
	const t = setup();
	t.runner.start("a");
	t.runner.start("b");
	assert.deepEqual(t.calls.map((c) => c.req), ["a"]);
	t.calls[0]?.ok("済み");
	await settle();
	assert.deepEqual(t.results, ["a→済み"]);
	t.runner.start("c");
	assert.equal(t.calls.length, 2);
});

test("途中の中身は届いた行で置き換わり、答え直しで空に戻る", () => {
	const t = setup();
	t.runner.start("a");
	const shown = () => {
		const s = t.last();
		return s?.status === "running" ? s.progress?.content : undefined;
	};
	t.calls[0]?.opts.onProgress?.({ stage: "writing", done: 1, total: 3, content: ["x"] });
	assert.deepEqual(shown(), ["x"]);
	t.calls[0]?.opts.onProgress?.({ stage: "thinking", content: [] });
	assert.deepEqual(shown(), []);
});

test("中止: signal を abort し、その後に届いた進み具合・結果・失敗は捨てる。次の呼び出しには混ざらない", async () => {
	const t = setup();
	t.runner.start("a");
	t.runner.cancel();
	assert.equal(t.calls[0]?.opts.signal?.aborted, true);
	assert.deepEqual(t.last(), { status: "idle", cancelled: true });
	t.runner.start("b");
	const n = t.states.length;
	t.calls[0]?.opts.onProgress?.({ stage: "verify", content: ["古い"] });
	t.calls[0]?.ok("古い結果");
	await settle();
	assert.equal(t.states.length, n);
	assert.deepEqual(t.results, []);
	assert.equal(t.calls[1]?.opts.signal?.aborted, false);
});

test("失敗: ApiCallError をそのまま渡し、もう一度始められる", async () => {
	const t = setup();
	t.runner.start("a");
	t.calls[0]?.ng(new ApiCallError("busy"));
	await settle();
	const s = t.last();
	assert.ok(s?.status === "failed" && s.error.code === "busy");
	assert.deepEqual(t.results, []);
	t.runner.start("a");
	assert.equal(t.calls.length, 2);
});

test("失敗の文: どのコードでも、何が起きたかと次にできることがあり、コードや英語が混じらない", () => {
	const codes: CallErrorCode[] = [...API_ERRORS, "network", "bad_response"];
	for (const code of codes) {
		for (const detail of [undefined, "invalid", "scheme", "ip", "HTTP 500"]) {
			for (const t of [errorText({ code, detail }), rankErrorText({ code, detail }), draftErrorText({ code, detail }), hpErrorText({ code, detail })]) {
				for (const s of [t.what, t.next]) {
					assert.match(s, /。$/, code);
					assert.doesNotMatch(s.replaceAll(/URL|AI|https:\/\//g, ""), /[A-Za-z_]/, `${code}: ${s}`);
				}
			}
		}
	}
});

test("1 日の回数の上限: 何の回数かを、API ごとに書く", () => {
	const limited = { code: "rate_limited", detail: undefined } as const;
	assert.match(rankErrorText(limited).what, /おすすめの制度を選べる回数/);
	assert.match(draftErrorText(limited).what, /下書きの作成と修正ができる回数/);
	assert.match(hpErrorText(limited).what, /ホームページを読み取れる回数/);
});
