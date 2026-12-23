import { test } from "node:test";
import assert from "node:assert/strict";
import { AnswersSchema, LIMITS, RankRequestSchema, ReadHpRequestSchema } from "../src/shared/api.ts";
import { readHpCore } from "../worker/api/readHp.ts";
import { readConfig } from "../worker/config.ts";
import { fakeCaller } from "./fixtures.ts";

test("答えの入力: 年月は YYYY-MM、人数は 0 以上の整数、知らない項目は断る", () => {
	assert.ok(AnswersSchema.safeParse({ founded: "2025-04", members: 8, pref: null }).success);
	assert.ok(!AnswersSchema.safeParse({ founded: "2025-4" }).success);
	assert.ok(!AnswersSchema.safeParse({ founded: "2025-13" }).success);
	assert.ok(!AnswersSchema.safeParse({ members: -1 }).success);
	assert.ok(!AnswersSchema.safeParse({ members: 1.5 }).success);
	assert.ok(!AnswersSchema.safeParse({ city: "倉敷市" }).success);
});

test("順位の入力: 事業の内容か使いたい費用のどちらかが必要。文字数に上限", () => {
	assert.ok(RankRequestSchema.safeParse({ answers: {}, activities: "こども食堂", need: "" }).success);
	assert.ok(!RankRequestSchema.safeParse({ answers: {}, activities: " ", need: "" }).success);
	assert.ok(!RankRequestSchema.safeParse({ answers: {}, activities: "あ".repeat(LIMITS.activities + 1), need: "" }).success);
	assert.ok(!ReadHpRequestSchema.safeParse({ url: "" }).success);
	assert.ok(ReadHpRequestSchema.safeParse({ url: " https://example.org " }).success);
});

test("設定: 系統は sonnet か opus、上限は正の数、鍵が無ければ null", () => {
	const env = { MODEL_READ: "sonnet", MODEL_RANK: "sonnet", MODEL_DRAFT: "opus", DAILY_LIMIT_USD: "5", ANTHROPIC_API_KEY: "k" };
	assert.deepEqual(readConfig(env), { models: { read: "sonnet", rank: "sonnet", draft: "opus" }, dailyLimitUsd: 5, apiKey: "k" });
	const quiet = console.error;
	console.error = () => undefined;
	try {
		assert.equal(readConfig({ ...env, ANTHROPIC_API_KEY: "" }), null);
		assert.equal(readConfig({ ...env, MODEL_DRAFT: "claude-opus-5-6" }), null);
		assert.equal(readConfig({ ...env, DAILY_LIMIT_USD: "-1" }), null);
	} finally {
		console.error = quiet;
	}
});

test("HP の読み取りの流れ: 読んだページを渡し、照合した値と読んだページの一覧を返す", async () => {
	const pages = [{ url: "https://example-npo.jp/", title: "トップ", text: "特定非営利活動法人よりみち食堂ネット（架空）\n所在地 岡山県倉敷市" }];
	const fake = fakeCaller([
		{
			fields: [
				{ key: "pref", found: true, value: "岡山県", url: "https://example-npo.jp/", quote: "所在地 岡山県倉敷市", note: "", inferred: false },
				{ key: "employees", found: true, value: "12", url: "https://example-npo.jp/", quote: "職員 12 名", note: "", inferred: false },
			],
			summary: { text: "", quotes: [] },
			need: { text: "", quotes: [] },
			activities: [],
			track: [],
		},
	]);
	const r = await readHpCore(pages, fake.caller, "sonnet");
	assert.ok(fake.seen[0]?.user.includes('<page url="https://example-npo.jp/">'));
	assert.equal(r.body.fields.pref?.value, "岡山県");
	assert.equal(r.body.fields.employees, null);
	assert.deepEqual(r.body.pages, [{ url: "https://example-npo.jp/", title: "トップ" }]);
	assert.deepEqual(r.body.dropped, [{ key: "employees", reason: "quote_not_found" }]);
	assert.equal(r.body.model, "claude-test-9");
});
