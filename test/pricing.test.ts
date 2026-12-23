import { test } from "node:test";
import assert from "node:assert/strict";
import { admit, estimateCost, familyOf, messageCost, tokenCost } from "../worker/lib/pricing.ts";
import { pickLatest } from "../worker/lib/models.ts";

const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
const T = (input: number, output: number, read = 0, write = 0) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: write });

test("単価: sonnet は入力 2・出力 10、opus は入力 4・出力 20 (USD / 100 万トークン)。キャッシュの読み出しは入力の 0.05 倍", () => {
	near(tokenCost(T(1_000_000, 0), "sonnet"), 2);
	near(tokenCost(T(0, 1_000_000), "sonnet"), 10);
	near(tokenCost(T(1_000_000, 1_000_000), "opus"), 24);
	near(tokenCost(T(0, 0, 1_000_000), "opus"), 0.2);
	near(tokenCost(T(0, 0, 0, 1_000_000), "sonnet"), 2.5);
	near(tokenCost({ input_tokens: null, output_tokens: null, cache_read_input_tokens: null, cache_creation_input_tokens: null }, "opus"), 0);
});

test("系統: id から読む。表に無い系統は null", () => {
	assert.equal(familyOf("claude-sonnet-5-6"), "sonnet");
	assert.equal(familyOf("claude-opus-4-8"), "opus");
	assert.equal(familyOf("claude-haiku-5-5"), null);
	assert.equal(familyOf("gpt"), null);
});

test("応答の額: iterations があれば試行ごとに足す (fallback で断った試行も含む)。表に無い系統は opus の単価", () => {
	const usage = { ...T(500, 100), iterations: [{ ...T(1000, 0), model: "claude-sonnet-5-6" }, { ...T(500, 100), model: "claude-sonnet-5-5" }, { ...T(1000, 1000), model: "claude-mystery-1" }] };
	near(messageCost(usage, "sonnet"), (1000 * 2 + 500 * 2 + 100 * 10 + 1000 * 4 + 1000 * 20) / 1_000_000);
	near(messageCost({ ...T(1000, 1000), iterations: null }, "opus"), (1000 * 4 + 1000 * 20) / 1_000_000);
	near(messageCost({ ...T(1000, 1000), iterations: [{ ...T(10, 10), model: null }] }, "sonnet"), (10 * 2 + 10 * 10) / 1_000_000);
});

test("見込みの額: 入力は 1 文字 1 トークン + 2000、出力は max_tokens まで", () => {
	near(estimateCost("sonnet", 8000, 16000), (10_000 * 2 + 16_000 * 10) / 1_000_000);
	assert.ok(estimateCost("opus", 1000, 32000) > estimateCost("sonnet", 1000, 32000));
});

test("受け付けの判定: 1 日の額を超えるなら daily_limit、次に IP の回数", () => {
	assert.equal(admit({ spentUsd: 4.8, estimateUsd: 0.3, dailyLimitUsd: 5, ipCount: 0, ipLimit: 5 }), "daily_limit");
	assert.equal(admit({ spentUsd: 4.7, estimateUsd: 0.3, dailyLimitUsd: 5, ipCount: 0, ipLimit: 5 }), "ok");
	assert.equal(admit({ spentUsd: 0, estimateUsd: 0.3, dailyLimitUsd: 5, ipCount: 5, ipLimit: 5 }), "rate_limited");
	assert.equal(admit({ spentUsd: 0, estimateUsd: 0.3, dailyLimitUsd: 5, ipCount: 4, ipLimit: 5 }), "ok");
	assert.equal(admit({ spentUsd: 5, estimateUsd: 0.1, dailyLimitUsd: 5, ipCount: 9, ipLimit: 5 }), "daily_limit");
});

test("版の選び方: 系統の接頭辞が合い、created_at が一番新しいもの。line が違うもの・引退したものは除く", () => {
	const models = [
		{ id: "claude-sonnet-5-5", created_at: "2026-09-01T00:00:00Z", line: "sonnet", lifecycle: "active" },
		{ id: "claude-sonnet-5-6", created_at: "2026-12-21T00:00:00Z", line: "sonnet", lifecycle: "active" },
		{ id: "claude-sonnet-9-9", created_at: "2027-01-01T00:00:00Z", line: "sonnet", lifecycle: "retired" },
		{ id: "claude-sonnet-x", created_at: "2027-02-01T00:00:00Z", line: "opus", lifecycle: "active" },
		{ id: "claude-opus-5-6", created_at: "2026-12-21T00:00:00Z", line: null, lifecycle: "active" },
		{ id: "claude-opus-5-5", created_at: "2026-11-01T00:00:00Z" },
		{ id: "claude-opus-bad", created_at: "not a date" },
		{ id: "my-claude-opus-7", created_at: "2028-01-01T00:00:00Z" },
	];
	assert.equal(pickLatest(models, "sonnet"), "claude-sonnet-5-6");
	assert.equal(pickLatest(models, "opus"), "claude-opus-5-6");
	assert.equal(pickLatest([], "opus"), null);
});
