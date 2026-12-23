import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiCallError, callApi, isReadHpPreview, isReadHpResponse, type FetchLike, type ProgressWith } from "../src/client/api.ts";
import type { Progress, ReadHpPreview, ReadHpResponse } from "../src/shared/api.ts";
import { readHpCore } from "../worker/api/readHp.ts";
import { ModelError } from "../worker/claude.ts";
import { wantsStream } from "../worker/http.ts";
import { HP_TOTAL } from "../worker/lib/progress.ts";
import { metered, type MeterArgs } from "../worker/metered.ts";
import { fakeCaller, fakeLedger, streamingCaller } from "./fixtures.ts";

const PAGES = [{ url: "https://example-npo.jp/", title: "トップ", text: "特定非営利活動法人よりみち食堂ネット（架空）\n所在地 岡山県倉敷市\n会員数 8名" }];
const FIELD = (key: string, value: string, quote: string) => ({ key, found: true, value, url: "https://example-npo.jp/", quote, note: "括弧 } と引用符 \" を含む", inferred: false });
const OUT = {
	fields: [FIELD("pref", "岡山県", "所在地 岡山県倉敷市"), FIELD("members", "8", "会員数 8名")],
	summary: { text: "倉敷市でこども食堂を開いている。", quotes: [{ quote: "所在地 岡山県倉敷市", url: "https://example-npo.jp/" }] },
	need: { text: "", quotes: [] },
	activities: [],
	track: [],
};

type Ledger = ReturnType<typeof fakeLedger>;

function args(ledger: Ledger, waits: Promise<unknown>[], stream: boolean, extra: Partial<MeterArgs> = {}): MeterArgs {
	return { ledger, waitUntil: (p) => waits.push(p), endpoint: "read-hp", ip: "203.0.113.1", stream, estimateUsd: 0.5, dailyLimitUsd: 5, now: new Date("2026-12-22T03:00:00Z"), ...extra };
}

/** console.log を黙らせて走らせる (rejected・client_gone などの記録) */
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
	const log = console.log;
	console.log = () => undefined;
	try {
		return await fn();
	} finally {
		console.log = log;
	}
}

async function readAll(res: Response): Promise<Record<string, unknown>[]> {
	const text = await res.text();
	return text
		.split("\n")
		.filter((l) => l !== "")
		.map((l) => JSON.parse(l));
}

const label = (e: Record<string, unknown>): string => (e.type === "progress" ? (e.stage === "writing" ? `w${String(e.done)}` : String(e.stage)) : String(e.type));

test("流す: 考える → 書いている (書き終えた項目の数) → 照合 → 結果。結果は JSON の応答と同じ。精算は実額", async () => {
	const ledger = fakeLedger();
	const waits: Promise<unknown>[] = [];
	const fake = streamingCaller([OUT], { size: 30 });
	const res = await quiet(() => metered(args(ledger, waits, true), (scope) => readHpCore(PAGES, fake.caller, "sonnet", scope)));
	assert.equal(res.status, 200);
	assert.equal(res.headers.get("content-type"), "application/x-ndjson; charset=utf-8");
	assert.equal(res.headers.get("cache-control"), "no-store");
	const events = await readAll(res);
	await Promise.all(waits);
	const labels = events.map(label);
	assert.equal(labels[0], "thinking");
	assert.deepEqual(labels.slice(-2), ["verify", "result"]);
	const done = events.filter((e) => e.stage === "writing").map((e) => Number(e.done));
	assert.deepEqual(done, [...done].sort((a, b) => a - b), "書き終えた数は減らない");
	assert.ok(new Set(done).size >= 4, `少しずつ増える: ${done.join(",")}`);
	assert.equal(done.at(-1), 2 + 4);
	assert.ok(events.filter((e) => e.stage === "writing").every((e) => e.total === HP_TOTAL));

	const plain = await quiet(() => metered(args(fakeLedger(), [], false), () => readHpCore(PAGES, fakeCaller([OUT]).caller, "sonnet")));
	assert.deepEqual(events.at(-1), { type: "result", body: await plain.json() });
	assert.deepEqual(ledger.settled, [{ id: "id-1", usd: 0.01, model: "claude-test-9" }]);
});

test("流す: 流し始める前の失敗 (回数・額の上限) は、今までどおり HTTP の状態つきの JSON", async () => {
	const ledger = fakeLedger("rate_limited");
	const res = await quiet(() => metered(args(ledger, [], true), () => Promise.reject(new Error("呼ばれない"))));
	assert.equal(res.status, 429);
	assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
	assert.deepEqual(await res.json(), { error: "rate_limited" });
	assert.deepEqual(ledger.settled, []);
});

test("流す: 流し始めた後の失敗は error の行で終わる。精算は分かった額で", async () => {
	const ledger = fakeLedger();
	const waits: Promise<unknown>[] = [];
	const res = await quiet(() =>
		metered(args(ledger, waits, true), async (scope) => {
			scope.progress({ stage: "thinking" });
			throw new ModelError("refused", "refused", 0.02, "claude-test-9");
		}),
	);
	assert.equal(res.status, 200);
	const events = await readAll(res);
	await Promise.all(waits);
	assert.deepEqual(events, [{ type: "progress", stage: "thinking" }, { type: "error", error: "refused" }]);
	assert.deepEqual(ledger.settled, [{ id: "id-1", usd: 0.02, model: "claude-test-9" }]);
});

test("流す: 途中で接続が切れたら、モデルの呼び出しを中止して精算する (額は分からないので確保した額のまま)", async () => {
	const ledger = fakeLedger();
	const waits: Promise<unknown>[] = [];
	// 最初のひとかたまりを流す前に、接続が切れるまで待つ
	const fake = streamingCaller([OUT], { each: (signal) => new Promise((r) => signal?.addEventListener("abort", () => r(), { once: true })) });
	await quiet(async () => {
		const res = await metered(args(ledger, waits, true), (scope) => readHpCore(PAGES, fake.caller, "sonnet", scope));
		assert.ok(res.body);
		const reader = res.body.getReader();
		const first = await reader.read();
		assert.match(new TextDecoder().decode(first.value), /"stage":"thinking"/);
		await reader.cancel();
		await Promise.all(waits);
	});
	assert.ok(fake.aborted(), "モデルの呼び出しは中止した");
	assert.deepEqual(ledger.settled, [{ id: "id-1", usd: null, model: "claude-test-9" }]);
});

test("流す: 黙っている時間が長いと、同じ進み具合を送り直す", async () => {
	const waits: Promise<unknown>[] = [];
	let first = true;
	const fake = streamingCaller([OUT], {
		size: 400,
		each: async () => {
			if (!first) return;
			first = false;
			await new Promise((r) => setTimeout(r, 80));
		},
	});
	const res = await quiet(() => metered(args(fakeLedger(), waits, true, { heartbeatMs: 10 }), (scope) => readHpCore(PAGES, fake.caller, "sonnet", scope)));
	const labels = (await readAll(res)).map(label);
	await Promise.all(waits);
	const repeats = labels.filter((l, i) => i > 0 && l === labels[i - 1] && l === "w0").length;
	assert.ok(repeats >= 2, labels.join(" "));
});

test("流す: 送り直しの行は、前の行と同じ中身を持つ (どの行もそれまでの中身の全体)", async () => {
	const waits: Promise<unknown>[] = [];
	let n = 0;
	// 2 片目 (項目を 1 つ書き終えた後) の前で待つ
	const fake = streamingCaller([OUT], {
		size: 200,
		each: async () => {
			if (n++ !== 1) return;
			await new Promise((r) => setTimeout(r, 80));
		},
	});
	const res = await quiet(() => metered(args(fakeLedger(), waits, true, { heartbeatMs: 10 }), (scope) => readHpCore(PAGES, fake.caller, "sonnet", scope)));
	const events = await readAll(res);
	await Promise.all(waits);
	const progress = events.filter((e) => e.type === "progress");
	const repeats = progress.filter((e, i) => i > 0 && JSON.stringify(e) === JSON.stringify(progress[i - 1]));
	assert.ok(repeats.length >= 2, `送り直した: ${repeats.length}`);
	const content = (e: Record<string, unknown> | undefined): ReadHpPreview => {
		assert.ok(isReadHpPreview(e?.content), "中身の形");
		return e.content;
	};
	assert.ok(repeats.some((e) => Object.keys(content(e).provisional.fields).length > 0), "送り直しにも、それまでに書き終えた項目が付く");
	assert.ok(progress.every((e) => content(e).pages.length === 1), "どの行にも読んだページが付く");
	// 中身は積み上げ: 書き終えた項目は減らない
	const counts = progress.map((e) => Object.keys(content(e).provisional.fields).length);
	assert.deepEqual(counts, [...counts].sort((x, y) => x - y));
	const last = progress.at(-1);
	assert.equal(last?.stage, "verify");
	const result = events.at(-1)?.body;
	assert.ok(isReadHpResponse(result));
	assert.deepEqual(content(last).provisional.fields, { pref: result.fields.pref, members: result.fields.members });
});

test("流さない (Accept が無い): 今までどおり JSON。精算は waitUntil で", async () => {
	const ledger = fakeLedger();
	const waits: Promise<unknown>[] = [];
	const res = await quiet(() => metered(args(ledger, waits, false), (scope) => readHpCore(PAGES, streamingCaller([OUT]).caller, "sonnet", scope)));
	assert.equal(res.status, 200);
	assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
	const body: unknown = await res.json();
	assert.ok(isReadHpResponse(body));
	assert.equal(body.fields.pref?.value, "岡山県");
	await Promise.all(waits);
	assert.deepEqual(ledger.settled, [{ id: "id-1", usd: 0.01, model: "claude-test-9" }]);
});

// ---------- 画面の部品 (src/client/api.ts) とつないで ----------

/** 応答の本文を size バイトずつに切り直す (行と UTF-8 の文字の途中で切れる)。signal で中止すると AbortError で止まる */
function rechunk(res: Response, size: number, signal: AbortSignal | null | undefined): Response {
	if (!res.body) return res;
	const src = res.body.getReader();
	let buf = new Uint8Array(0);
	const out = new ReadableStream<Uint8Array>({
		start(c) {
			signal?.addEventListener("abort", () => {
				c.error(new DOMException("中止", "AbortError"));
				src.cancel().catch(() => undefined);
			});
		},
		async pull(c) {
			while (buf.byteLength === 0) {
				const { done, value } = await src.read();
				if (done) {
					c.close();
					return;
				}
				buf = value;
			}
			c.enqueue(buf.slice(0, size));
			buf = buf.slice(size);
		},
		cancel(reason) {
			return src.cancel(reason);
		},
	});
	return new Response(out, { status: res.status, headers: res.headers });
}

/** 画面の fetch の代わりに、サーバーの流れを直接つなぐ */
function serve(ledger: Ledger, waits: Promise<unknown>[], run: Parameters<typeof metered<ReadHpResponse>>[1], size = 3): FetchLike {
	return async (path, init) => {
		const request = new Request(`https://grants.example${path}`, init);
		const res = await metered(args(ledger, waits, wantsStream(request)), run);
		return rechunk(res, size, init.signal);
	};
}

test("画面の部品: 行と UTF-8 の文字の途中で切れて届いても、進み具合を順に渡し、結果を返す", async () => {
	const ledger = fakeLedger();
	const waits: Promise<unknown>[] = [];
	const seen: Progress[] = [];
	const body = await quiet(() =>
		callApi("/api/read-hp", { url: "https://example-npo.jp/" }, isReadHpResponse, { onProgress: (p) => seen.push(p) }, serve(ledger, waits, (scope) => readHpCore(PAGES, streamingCaller([OUT], { size: 25 }).caller, "sonnet", scope))),
	);
	await Promise.all(waits);
	assert.equal(body.fields.members?.value, 8);
	assert.equal(body.summary?.text, "倉敷市でこども食堂を開いている。");
	assert.equal(seen[0]?.stage, "thinking");
	assert.equal(seen.at(-1)?.stage, "verify");
	assert.ok(seen.filter((p) => p.stage === "writing").length >= 4);
});

test("画面の部品: 途中の中身を型の付いた形で onProgress に渡す (中身の無い行・形の違う中身は null)", async () => {
	const waits: Promise<unknown>[] = [];
	const seen: ProgressWith<ReadHpPreview>[] = [];
	const read = (x: unknown): ReadHpPreview | null => (isReadHpPreview(x) ? x : null);
	const body = await quiet(() =>
		callApi("/api/read-hp", {}, isReadHpResponse, { onProgress: (p) => seen.push(p) }, serve(fakeLedger(), waits, (scope) => readHpCore(PAGES, streamingCaller([OUT], { size: 25 }).caller, "sonnet", scope)), read),
	);
	await Promise.all(waits);
	assert.ok(seen.every((p) => p.content !== null));
	assert.deepEqual(seen.at(-1)?.content?.provisional.fields.members, body.fields.members);
	assert.ok(seen.some((p) => p.content?.provisional.fields.pref && !p.content.provisional.fields.members), "項目は書き終えた順に届く");

	const lines = [
		{ type: "progress", stage: "thinking" },
		{ type: "progress", stage: "writing", done: 1, total: 13, content: { pages: "形が違う" } },
		{ type: "progress", stage: "writing", done: 2, total: 13, content: { pages: [], provisional: { fields: {}, activities: [], track: [] }, later: 1 } },
		{ type: "result", body: await (await quiet(() => metered(args(fakeLedger(), [], false), () => readHpCore(PAGES, fakeCaller([OUT]).caller, "sonnet")))).json() },
	];
	const got: (ReadHpPreview | null)[] = [];
	await callApi("/api/read-hp", {}, isReadHpResponse, { onProgress: (p) => got.push(p.content) }, async () => new Response(lines.map((l) => JSON.stringify(l)).join("\n"), { headers: { "content-type": "application/x-ndjson" } }), read);
	assert.deepEqual(got, [null, null, { pages: [], provisional: { fields: {}, activities: [], track: [] }, later: 1 }]);
});

test("画面の部品: HTTP の状態つきの失敗も、流れの中の失敗も、同じ ApiCallError (code と detail)", async () => {
	const limited = callApi("/api/read-hp", {}, isReadHpResponse, {}, serve(fakeLedger("daily_limit"), [], () => Promise.reject(new Error("呼ばれない"))));
	await quiet(() => assert.rejects(limited, (e) => e instanceof ApiCallError && e.code === "daily_limit" && e.status === 429));
	const waits: Promise<unknown>[] = [];
	const refused = callApi(
		"/api/read-hp",
		{},
		isReadHpResponse,
		{},
		serve(fakeLedger(), waits, async () => {
			throw new ModelError("busy", "混んでいる", 0, null);
		}),
	);
	await quiet(() => assert.rejects(refused, (e) => e instanceof ApiCallError && e.code === "busy" && e.status === null));
	await Promise.all(waits);
});

test("画面の部品: 中止すると aborted で止まり、サーバーはモデルの呼び出しを中止して精算する", async () => {
	const ledger = fakeLedger();
	const waits: Promise<unknown>[] = [];
	const ctrl = new AbortController();
	const fake = streamingCaller([OUT], { each: (signal) => new Promise((r) => signal?.addEventListener("abort", () => r(), { once: true })) });
	const call = callApi(
		"/api/read-hp",
		{},
		isReadHpResponse,
		{
			signal: ctrl.signal,
			onProgress: (p) => {
				if (p.stage === "writing") ctrl.abort();
			},
		},
		serve(ledger, waits, (scope) => readHpCore(PAGES, fake.caller, "sonnet", scope), 1000),
	);
	await quiet(async () => {
		await assert.rejects(call, (e) => e instanceof ApiCallError && e.code === "aborted");
		await Promise.all(waits);
	});
	assert.ok(fake.aborted());
	assert.deepEqual(ledger.settled, [{ id: "id-1", usd: null, model: "claude-test-9" }]);
});
