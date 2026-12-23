import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SampleSchema } from "../src/shared/sample.ts";

// localStorage の偽物と、別のタブからの合図。読み込んだときに見るものがあるので、先に置いてから import() する
const saved = new Map<string, string>();
const written: string[] = [];
let broken = false;
let reloads = 0;
const handlers = new Map<string, ((e: object) => void)[]>();
const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, value });
put("localStorage", {
	get length() {
		return saved.size;
	},
	key: (i: number) => [...saved.keys()][i] ?? null,
	getItem: (k: string) => saved.get(k) ?? null,
	setItem: (k: string, v: string) => {
		written.push(k);
		saved.set(k, v);
	},
	removeItem: (k: string) => {
		if (broken) throw new Error("SecurityError");
		saved.delete(k);
	},
});
put("addEventListener", (type: string, f: (e: object) => void) => void handlers.set(type, [...(handlers.get(type) ?? []), f]));
put("location", { reload: () => void reloads++ });
const emit = (type: string, e: object) => {
	for (const f of handlers.get(type) ?? []) f(e);
};

const store = await import("../src/client/store.ts");
const results = await import("../src/client/results.ts");
const drafts = await import("../src/client/drafts.ts");
const { hpSlot } = await import("../src/client/hpResult.ts");
const { ownPrepSlot, samplePrepSlot, savePrep } = await import("../src/client/prep.ts");
const { adoptHp, enterSample } = await import("../src/client/org.ts");
const { eraseAll } = await import("../src/client/erase.ts");
const { storeDraft } = await import("../src/shared/draftDoc.ts");

const SAMPLE = SampleSchema.parse(JSON.parse(readFileSync(new URL("../src/data/sample.json", import.meta.url), "utf8")));
const draft = SAMPLE.drafts[0]?.draft;
assert.ok(draft);
const made = storeDraft(draft, "k", "t");

/** 自分の団体の情報・結果・下書きを置き、見本でも選び直して下書きを作った状態 */
function fill(): void {
	adoptHp(SAMPLE.readHp, "https://own.example/");
	results.saveRank(store.getProfile(), SAMPLE.rank);
	drafts.saveDraft({ source: "hp" }, made);
	savePrep({ source: "hp", hpUrl: "https://own.example/" }, made.programId, "体制を決める", "当番で行う");
	enterSample(SAMPLE);
	results.saveRank(store.getProfile(), SAMPLE.rank);
	drafts.saveDraft({ source: "sample" }, made);
	savePrep({ source: "sample", hpUrl: null }, made.programId, "体制を決める", "見本の内容");
}
const assertEmpty = () => {
	assert.deepEqual(store.getProfile(), store.EMPTY_PROFILE);
	for (const s of [store.ownProfileSlot, store.sampleTrialSlot, hpSlot, results.sampleRankSlot, drafts.sampleDraftsSlot, ownPrepSlot, samplePrepSlot, drafts.ownDraftSlot(made.programId)]) assert.equal(s.get(), null);
	assert.equal(results.getStoredRank(), null);
};

test("このアプリが置いたものを全部消し、画面が持つ値も空にする。ほかのキーは触らない", () => {
	fill();
	saved.set("grants-app:draft:v1:not-opened", "開いていない制度の下書き");
	saved.set("grants-app:old:v0", "前の版が置いたもの");
	saved.set("other", "ほかのもの");
	assert.equal([...saved.keys()].filter((k) => k.startsWith("grants-app:")).length, 11);
	let told = 0;
	store.ownProfileSlot.subscribe(() => told++);
	assert.equal(eraseAll(), true);
	assert.deepEqual([...saved], [["other", "ほかのもの"]]);
	assert.equal(told, 1);
	assertEmpty();
});

test("消した後に入力を始めても、消した情報は書き戻されない", () => {
	fill();
	eraseAll();
	store.patchProfile({ need: "机" });
	assert.deepEqual(JSON.parse(saved.get("grants-app:profile:v1") ?? ""), { ...store.EMPTY_PROFILE, need: "机" });
	// 消す前に作り始めた見本の下書きが遅れて届いても、置かない
	drafts.saveDraft({ source: "sample" }, made);
	assert.deepEqual([...saved.keys()].sort(), ["grants-app:profile:v1", "other"]);
	eraseAll();
});

test("別のタブで消したら、このタブの値も空にして開き直す。localStorage には触らない", () => {
	fill();
	// 別のタブが消した後に、新しく入力した状態
	saved.clear();
	saved.set("grants-app:profile:v1", "別のタブの新しい入力");
	written.length = 0;
	emit("storage", { key: "grants-app:erased", newValue: null });
	assert.equal(reloads, 0);
	emit("storage", { key: "grants-app:erased", newValue: "1" });
	assert.equal(reloads, 1);
	assertEmpty();
	assert.deepEqual([[...saved], written], [[["grants-app:profile:v1", "別のタブの新しい入力"]], []]);
	saved.clear();
});

test("消すと、別のタブに合図が 1 回出る", () => {
	written.length = 0;
	eraseAll();
	assert.deepEqual(written, ["grants-app:erased"]);
	assert.equal(saved.size, 0);
});

test("止まっていた画面が「戻る」で復元されたら、消えた情報を持ち続けない", () => {
	fill();
	saved.clear();
	emit("pageshow", { persisted: false });
	assert.notEqual(store.ownProfileSlot.get(), null);
	emit("pageshow", { persisted: true });
	assertEmpty();
});

test("消せなかったら false。画面の値は残す", () => {
	fill();
	broken = true;
	assert.equal(eraseAll(), false);
	assert.equal(store.getProfile().source, "sample");
	broken = false;
	assert.equal(eraseAll(), true);
});
