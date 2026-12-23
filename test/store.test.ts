import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SampleSchema } from "../src/shared/sample.ts";
import { editTrack, editWork, workName, type Profile } from "../src/shared/profile.ts";

// localStorage の偽物。store.ts などは読み込んだときに localStorage を読むので、先に置いてから import() する
const saved = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
	configurable: true,
	value: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) },
});
const store = await import("../src/client/store.ts");
const results = await import("../src/client/results.ts");
const { hpSlot } = await import("../src/client/hpResult.ts");
const { adoptHp, enterSample, leaveSample } = await import("../src/client/org.ts");

const SAMPLE = SampleSchema.parse(JSON.parse(readFileSync(new URL("../src/data/sample.json", import.meta.url), "utf8")));
const OWN: Profile = { orgName: "自分の団体", hpUrl: null, answers: { pref: "熊本県", can_advance_money: true }, activities: "清掃", need: "道具", works: [], track: [], confirmed: [], source: "manual" };
const RANK = { picks: [], skips: [], peers: [], candidates: 3, model: "m", fallback: false };

/** 自分の団体の分だけを取り出す */
const ownSaved = () => ["profile", "rank", "hp"].map((k) => saved.get(`grants-app:${k}:v1`));

test("見本を試しても、自分の団体の情報・rank・read-hp の結果は変わらず、戻ると元のとおりに見える", () => {
	adoptHp(SAMPLE.readHp, "https://own.example/");
	store.setProfile(OWN);
	results.saveRank(OWN, RANK);
	const before = ownSaved();
	assert.ok(before.every((x) => x !== undefined));

	enterSample(SAMPLE);
	assert.equal(store.getProfile().source, "sample");
	assert.equal(store.getProfile().orgName, SAMPLE.profile.orgName);
	// 見本のまま団体の情報を変え、選び直しても、自分の側は変わらない
	store.updateAnswers({ can_advance_money: true });
	store.setProfile({ ...store.getProfile(), need: "机", source: "manual" });
	assert.equal(store.getProfile().source, "sample");
	assert.equal(store.getProfile().need, "机");
	results.saveRank(store.getProfile(), { ...RANK, candidates: 99 });
	assert.deepEqual(ownSaved(), before);

	leaveSample();
	assert.deepEqual(store.getProfile(), OWN);
	assert.equal(results.getStoredRank()?.rank.candidates, 3);
	assert.deepEqual(ownSaved(), before);
	assert.deepEqual([...saved.keys()].sort(), ["grants-app:hp:v1", "grants-app:profile:v1", "grants-app:rank:v1"]);
});

test("見本をやめた後に遅れて届いた見本の書き換えは、自分の団体の情報に入らない", () => {
	store.setProfile(OWN);
	enterSample(SAMPLE);
	const late = { ...store.getProfile(), need: "遅れた入力" };
	leaveSample();
	store.setProfile(late);
	assert.deepEqual(store.getProfile(), OWN);
});

test("見本に入り直すと、前に変えた見本の情報と結果は残っていない", () => {
	enterSample(SAMPLE);
	store.updateAnswers({ pref: "東京都" });
	results.saveRank(store.getProfile(), RANK);
	enterSample(SAMPLE);
	assert.equal(store.getProfile().answers.pref, SAMPLE.profile.answers.pref);
	assert.equal(results.sampleRankSlot.get(), null);
	leaveSample();
});

test("見本のままホームページを読み取ったら、見本をやめて読み取った団体になる。結果 (出典・ページ) も置く", () => {
	store.setProfile(OWN);
	enterSample(SAMPLE);
	adoptHp(SAMPLE.readHp, "https://new.example/");
	assert.equal(store.sampleTrialSlot.get(), null);
	assert.equal(store.getProfile().source, "hp");
	assert.equal(store.getProfile().hpUrl, "https://new.example/");
	assert.equal(hpSlot.get()?.url, "https://new.example/");
	assert.deepEqual(hpSlot.get()?.readHp.pages, SAMPLE.readHp.pages);
});

test("同じホームページを読み取り直したら、費用の立て替えと事業のチェックを引き継ぐ。別のホームページなら引き継がない", () => {
	adoptHp(SAMPLE.readHp, "https://again.example/");
	store.updateAnswers({ can_advance_money: true });
	store.patchProfile({ works: store.getProfile().works.map((w, i) => ({ ...w, target: i > 0 })) });
	adoptHp(SAMPLE.readHp, "https://www.again.example");
	assert.equal(store.getProfile().answers.can_advance_money, true);
	assert.deepEqual(store.getProfile().works.map((w) => w.target), SAMPLE.readHp.activities.map((_, i) => i > 0));
	adoptHp(SAMPLE.readHp, "https://new.example/");
	assert.equal(store.getProfile().answers.can_advance_money, null);
	assert.deepEqual(store.getProfile().works.map((w) => w.target), SAMPLE.readHp.activities.map((a) => a.target));
});

test("読み直し: 置いたものは次に開いたときも読め、形の違うものは無いものとして扱う", async () => {
	const { slot } = await import("../src/client/slot.ts");
	const { StoredHpSchema } = await import("../src/shared/results.ts");
	assert.equal(slot("grants-app:hp:v1", StoredHpSchema).get()?.url, "https://new.example/");
	saved.set("x", '{"url":1}');
	saved.set("y", "{壊れた");
	assert.equal(slot("x", StoredHpSchema).get(), null);
	assert.equal(slot("y", StoredHpSchema).get(), null);
});

test("直した文が無い前の形で置いた団体の情報も開け、チェックと入力が残る。その上から直せる", () => {
	adoptHp(SAMPLE.readHp, "https://old.example/");
	const { works, track, ...rest } = store.getProfile();
	const kept = track.slice(1);
	saved.set("grants-app:profile:v1", JSON.stringify({ ...rest, need: "前の入力", works: works.map(({ name, what, stage }) => ({ name, what, stage, target: false })), track: kept }));
	store.ownProfileSlot.reload();
	const p = store.getProfile();
	assert.equal(p.need, "前の入力");
	assert.deepEqual(p.track, kept);
	assert.deepEqual(p.works.map((w) => [w.name, w.target]), works.map((w) => [w.name, false]));
	store.patchProfile({ works: p.works.map((w) => editWork(w, { name: `${w.name}（直した）` })), trackEdits: editTrack(p.trackEdits, kept[0] ?? "", "直した実績") });
	store.ownProfileSlot.reload();
	assert.deepEqual(store.getProfile().works.map(workName), works.map((w) => `${w.name}（直した）`));
	assert.deepEqual(store.getProfile().trackEdits, [{ read: kept[0], text: "直した実績" }]);
	assert.deepEqual(store.getProfile().track, kept);
});

test("見本の団体名・事業・実績を直しても、自分の団体の情報は変わらず、見本に入り直すと元に戻る", () => {
	store.setProfile(OWN);
	const before = saved.get("grants-app:profile:v1");
	enterSample(SAMPLE);
	const p = store.getProfile();
	store.patchProfile({ orgName: "直した名前", works: p.works.map((w) => editWork(w, { what: "直した内容" })), trackEdits: editTrack(p.trackEdits, p.track[0] ?? "", "直した実績") });
	assert.equal(store.getProfile().works[0]?.edited?.what, "直した内容");
	assert.equal(saved.get("grants-app:profile:v1"), before);
	enterSample(SAMPLE);
	assert.deepEqual(store.getProfile(), { ...SAMPLE.profile, source: "sample" });
	leaveSample();
	assert.deepEqual(store.getProfile(), OWN);
});
