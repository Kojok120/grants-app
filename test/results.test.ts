import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { editTrack, editWork, EMPTY_PROFILE, type Profile } from "../src/shared/profile.ts";
import { draftInputKey, draftRequestOf, isStale, rankInputKey, rankRequestOf, StoredRankSchema } from "../src/shared/results.ts";
import { SampleSchema } from "../src/shared/sample.ts";

const P: Profile = { ...EMPTY_PROFILE, answers: { legal_form: "特定非営利活動法人", pref: "岡山県" }, activities: "こども食堂", need: "冷蔵庫", source: "manual" };

test("rank の入力: 未入力 (省略・null)・答えの順・前後の空白は同じとみなし、答えや自由記述が変われば変わる", () => {
	const k = rankInputKey(P);
	assert.equal(rankInputKey({ ...P, answers: { pref: "岡山県", legal_form: "特定非営利活動法人", members: null } }), k);
	assert.equal(rankInputKey({ ...P, activities: " こども食堂\n" }), k);
	assert.notEqual(rankInputKey({ ...P, answers: { ...P.answers, members: 8 } }), k);
	assert.notEqual(rankInputKey({ ...P, need: "冷蔵庫と教材" }), k);
	// 団体名・ホームページ・出どころは rank の入力ではない
	const renamed: Profile = { ...P, orgName: "別の名前", hpUrl: "https://example.org/", source: "hp" };
	assert.equal(rankInputKey(renamed), k);
	assert.deepEqual(rankRequestOf(P), { answers: P.answers, activities: "こども食堂", need: "冷蔵庫" });
});

test("rank の入力: 事業のチェックを変えると変わる (選び直しが要る)。確かめた印は入力ではない。draft の入力も同じ文を使う", () => {
	const works: Profile["works"] = [{ name: "食堂", what: "食事を出す", stage: "実施中", target: true }, { name: "送迎", what: "車で送る", stage: "実施中", target: true }];
	const p: Profile = { ...P, orgName: " 自分の団体 ", works };
	const k = rankInputKey(p);
	assert.notEqual(k, rankInputKey(P));
	assert.notEqual(rankInputKey({ ...p, works: works.map((w) => ({ ...w, target: w.name === "食堂" })) }), k);
	assert.notEqual(rankInputKey({ ...p, track: ["24回開催"] }), k);
	const seen: Profile = { ...p, confirmed: ["members"] };
	assert.equal(rankInputKey(seen), k);
	assert.deepEqual(draftRequestOf(p, "p1"), { programId: "p1", orgName: "自分の団体", ...rankRequestOf(p) });
	assert.equal(draftRequestOf({ ...p, orgName: " " }, "p1").orgName, null);
});

test("置いた結果が古いか (団体の情報が変わったか)", () => {
	const stored = { input: rankInputKey(P) };
	assert.equal(isStale(stored, P), false);
	assert.equal(isStale(stored, { ...P, answers: { ...P.answers, can_advance_money: true } }), true);
});

test("置く形: 見本の rank の結果をそのまま置ける。項目の違うものは読まない", () => {
	const sample = SampleSchema.parse(JSON.parse(readFileSync(new URL("../src/data/sample.json", import.meta.url), "utf8")));
	const stored = { input: rankInputKey(sample.profile), savedAt: "2026-12-22T03:00:00.000Z", rank: sample.rank };
	assert.deepEqual(StoredRankSchema.parse(JSON.parse(JSON.stringify(stored))), stored);
	assert.equal(StoredRankSchema.safeParse({ ...stored, extra: 1 }).success, false);
	assert.equal(StoredRankSchema.safeParse({ ...stored, rank: { picks: [] } }).success, false);
});

test("直した事業と実績は、おすすめと下書きの両方の入力に入り、前の結果は古くなる。元に戻せば古くない。団体名は下書きだけに入る", () => {
	const p: Profile = { ...P, orgName: "読み取った名前", works: [{ name: "食堂", what: "食事を出す", stage: "実施中", target: true }], track: ["612人が利用"], source: "hp" };
	const [rank, draft] = [rankInputKey(p), draftInputKey(p)];
	const cases: [Profile, string][] = [
		[{ ...p, works: p.works.map((w) => editWork(w, { name: "子ども食堂" })) }, "- 子ども食堂 (実施中): 食事を出す"],
		[{ ...p, works: p.works.map((w) => editWork(w, { what: "夕食を出す" })) }, "- 食堂 (実施中): 夕食を出す"],
		[{ ...p, trackEdits: editTrack(undefined, "612人が利用", "640人が利用") }, "- 640人が利用"],
	];
	for (const [edited, line] of cases) {
		assert.ok(rankRequestOf(edited).activities.split("\n").includes(line), line);
		assert.ok(draftRequestOf(edited, "p1").activities.split("\n").includes(line), line);
		assert.equal(isStale({ input: rank }, edited), true);
		assert.notEqual(draftInputKey(edited), draft);
	}
	assert.equal(rankInputKey({ ...p, works: cases[0]?.[0].works.map((w) => editWork(w, { name: "食堂" })) ?? [], trackEdits: [] }), rank);
	const renamed: Profile = { ...p, orgName: "直した名前" };
	assert.equal(draftRequestOf(renamed, "p1").orgName, "直した名前");
	assert.notEqual(draftInputKey(renamed), draft);
	assert.equal(isStale({ input: rank }, renamed), false);
});
