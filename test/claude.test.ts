import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { apiErrorCode, failureCost, type UsageSnapshot } from "../worker/claude.ts";
import { tokenCost } from "../worker/lib/pricing.ts";

const usage = (input: number, output: number): UsageSnapshot["usage"] => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, iterations: null });
const body = (type: string) => ({ type: "error", error: { type, message: type } });
const overloadedMidStream = () => new Anthropic.APIError(undefined, body("overloaded_error"), undefined, new Headers(), "overloaded_error");

test("失敗の額: 出力の途中で切れた (stop_reason が届いていない) ときは分からないので null (見込みの額で精算する)", () => {
	// message_start の後、出力の途中で error の行が届いた。写しの output_tokens は最後まで増えないので使わない
	assert.equal(failureCost(overloadedMidStream(), { stop_reason: null, usage: usage(30_000, 1) }, "sonnet"), null);
	// 出力の途中で通信が切れた (SDK は AnthropicError にする)
	assert.equal(failureCost(new Anthropic.AnthropicError("terminated"), { stop_reason: null, usage: usage(30_000, 1) }, "sonnet"), null);
	// 接続のエラー: 要求が届いて課金されたかが分からない
	assert.equal(failureCost(new Anthropic.APIConnectionError({ message: "Connection error." }), null, "sonnet"), null);
});

test("失敗の額: 応答の前に HTTP の状態つきで断られたら 0。最後まで届いた応答は usage から数える", () => {
	assert.equal(failureCost(new Anthropic.RateLimitError(429, body("rate_limit_error"), undefined, new Headers()), null, "sonnet"), 0);
	assert.equal(failureCost(new Anthropic.InternalServerError(529, body("overloaded_error"), undefined, new Headers()), null, "opus"), 0);
	// max_tokens で切れて解析に失敗した (message_delta まで届いた)
	assert.equal(failureCost(new Anthropic.AnthropicError("parse"), { stop_reason: "max_tokens", usage: usage(30_000, 16_000) }, "sonnet"), tokenCost(usage(30_000, 16_000), "sonnet"));
});

test("API のエラーの区分: 混んでいる (429・5xx・途中の overloaded) は busy、鍵の誤りは not_configured、ほかは model_failed", () => {
	assert.equal(apiErrorCode(new Anthropic.RateLimitError(429, body("rate_limit_error"), undefined, new Headers())), "busy");
	assert.equal(apiErrorCode(overloadedMidStream()), "busy");
	assert.equal(apiErrorCode(new Anthropic.AuthenticationError(401, body("authentication_error"), undefined, new Headers())), "not_configured");
	assert.equal(apiErrorCode(new Anthropic.BadRequestError(400, body("invalid_request_error"), undefined, new Headers())), "model_failed");
	assert.equal(apiErrorCode(new Anthropic.APIConnectionError({ message: "Connection error." })), "model_failed");
});
