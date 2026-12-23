import { test } from "node:test";
import assert from "node:assert/strict";
import type { z } from "zod";
import { ApiCallError, callApi, isDraftResponse, isRankResponse } from "../src/client/api.ts";
import { flushLines, parseEvent, splitLines } from "../src/client/ndjson.ts";
import type { ErrorEvent, ErrorEventSchema, ProgressEvent, ProgressEventSchema } from "../src/shared/api.ts";

// 型とスキーマが食い違っていないこと (食い違えば typecheck で落ちる)
const toType = (e: z.infer<typeof ProgressEventSchema>): ProgressEvent => e;
const toSchema = (e: ProgressEvent): z.infer<typeof ProgressEventSchema> => e;
const errToType = (e: z.infer<typeof ErrorEventSchema>): ErrorEvent => e;
void [toType, toSchema, errToType];

const enc = new TextEncoder();

/** バイトを決まった長さの並びで切り、splitLines を順に通して、出てきた行を全部返す */
function splitAll(bytes: Uint8Array, sizes: readonly number[]): string[] {
	const out: string[] = [];
	let pending: Uint8Array = new Uint8Array(0);
	let at = 0;
	let k = 0;
	while (at < bytes.byteLength) {
		const n = sizes[k++ % sizes.length] ?? 1;
		const r = splitLines(pending, bytes.subarray(at, at + n));
		out.push(...r.lines);
		pending = r.pending;
		at += n;
	}
	return [...out, ...flushLines(pending)];
}

const LINES = [
	JSON.stringify({ type: "progress", stage: "writing", done: 1, total: 7, section: "problem" }),
	JSON.stringify({ type: "result", body: { text: "倉敷市の「こども食堂」🍙【利用者数】\n改行と \\ と \" を含む" } }),
	JSON.stringify({ type: "error", error: "busy", detail: "混んでいる" }),
];

test("行に分ける: チャンクの境目で行や UTF-8 の文字 (3・4 バイト) が切れても、同じ行に分ける", () => {
	const bytes = enc.encode(`${LINES.join("\n")}\n`);
	for (const sizes of [[1], [2], [3], [5, 1, 7], [4096]]) assert.deepEqual(splitAll(bytes, sizes), LINES, `sizes=${sizes.join(",")}`);
});

test("行に分ける: 最後の行に改行が無くても残りから読む。\\r\\n と空の行も扱う", () => {
	assert.deepEqual(splitAll(enc.encode(`${LINES[0]}\r\n\n  \n${LINES[1]}`), [3]), [LINES[0], LINES[1]]);
	const r = splitLines(new Uint8Array(0), enc.encode('{"a":'));
	assert.deepEqual(r.lines, []);
	assert.equal(new TextDecoder().decode(r.pending), '{"a":');
	assert.deepEqual(flushLines(new Uint8Array(0)), []);
});

test("行を読む: progress・result・error を読む。読めない行・知らない段階は null (読み飛ばす)", () => {
	assert.deepEqual(parseEvent(LINES[0] ?? ""), { type: "progress", stage: "writing", done: 1, total: 7, section: "problem" });
	assert.deepEqual(parseEvent('{"type":"progress","stage":"fetch","done":3,"total":null}'), { type: "progress", stage: "fetch", done: 3, total: null });
	assert.equal(parseEvent(LINES[1] ?? "")?.type, "result");
	assert.deepEqual(parseEvent(LINES[2] ?? ""), { type: "error", error: "busy", detail: "混んでいる" });
	assert.equal(parseEvent('{"type":"progress","stage":"dreaming"}'), null);
	// 途中の中身はそのまま通す (形は API ごとに src/client/api.ts で確かめる)
	assert.deepEqual(parseEvent('{"type":"progress","stage":"thinking","content":{"provisional":{"x":1}},"later":true}'), { type: "progress", stage: "thinking", content: { provisional: { x: 1 } } });
	assert.equal(parseEvent('{"type":"error","error":"no_such_code"}'), null);
	assert.equal(parseEvent("{"), null);
});

/** 決めた応答を返す fetch の偽物 */
const respond =
	(body: string, init: ResponseInit) =>
	async (): Promise<Response> =>
		new Response(body, init);
const NDJSON = { headers: { "content-type": "application/x-ndjson; charset=utf-8" } };

test("画面の部品: 結果の前に流れが終わったら network、形の違う結果は bad_response", async () => {
	const cut = respond(`${JSON.stringify({ type: "progress", stage: "thinking" })}\n`, NDJSON);
	await assert.rejects(callApi("/api/rank", {}, isRankResponse, {}, cut), (e) => e instanceof ApiCallError && e.code === "network");
	const odd = respond(`${JSON.stringify({ type: "result", body: { picks: "x" } })}\n`, NDJSON);
	await assert.rejects(callApi("/api/rank", {}, isRankResponse, {}, odd), (e) => e instanceof ApiCallError && e.code === "bad_response");
	const garbage = respond("<html>\n", NDJSON);
	await assert.rejects(callApi("/api/rank", {}, isRankResponse, {}, garbage), (e) => e instanceof ApiCallError && e.code === "bad_response");
});

test("画面の部品: 流さない応答 (JSON) と、JSON でない HTTP の失敗も受ける", async () => {
	const ok = respond(JSON.stringify({ picks: [], skips: [], peers: [], candidates: 0, model: "", fallback: false }), { headers: { "content-type": "application/json" } });
	assert.deepEqual(await callApi("/api/rank", {}, isRankResponse, {}, ok), { picks: [], skips: [], peers: [], candidates: 0, model: "", fallback: false });
	const bad = respond(JSON.stringify({ error: "bad_request", detail: "activities: 必要" }), { status: 400, headers: { "content-type": "application/json" } });
	await assert.rejects(callApi("/api/rank", {}, isRankResponse, {}, bad), (e) => e instanceof ApiCallError && e.code === "bad_request" && e.detail === "activities: 必要" && e.status === 400);
	const page = respond("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } });
	await assert.rejects(callApi("/api/draft", {}, isDraftResponse, {}, page), (e) => e instanceof ApiCallError && e.code === "bad_response" && e.status === 502);
	const down = async (): Promise<Response> => {
		throw new TypeError("fetch failed");
	};
	await assert.rejects(callApi("/api/draft", {}, isDraftResponse, {}, down), (e) => e instanceof ApiCallError && e.code === "network");
});

test("画面の部品: 要求は POST の JSON で、NDJSON を受けると伝える", async () => {
	const seen: RequestInit[] = [];
	const capture = async (_path: string, init: RequestInit): Promise<Response> => {
		seen.push(init);
		return new Response(JSON.stringify({ picks: [], skips: [], peers: [], candidates: 0, model: "", fallback: false }), { headers: { "content-type": "application/json" } });
	};
	await callApi("/api/rank", { activities: "こども食堂" }, isRankResponse, {}, capture);
	const init = seen[0];
	assert.ok(init);
	assert.equal(init.method, "POST");
	assert.equal(init.body, JSON.stringify({ activities: "こども食堂" }));
	assert.deepEqual(init.headers, { "content-type": "application/json", accept: "application/x-ndjson, application/json;q=0.5" });
});
