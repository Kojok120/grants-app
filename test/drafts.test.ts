import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Profile } from "../src/shared/profile.ts";
import { SampleSchema } from "../src/shared/sample.ts";

// localStorage の偽物。full のあいだは書き込みが失敗する (容量の上限)
const saved = new Map<string, string>();
let full = false;
const handlers: ((e: { key: string | null }) => void)[] = [];
Object.defineProperty(globalThis, "localStorage", {
	configurable: true,
	value: {
		getItem: (k: string) => saved.get(k) ?? null,
		setItem: (k: string, v: string) => {
			if (full) throw new Error("QuotaExceededError");
			saved.set(k, v);
		},
		removeItem: (k: string) => void saved.delete(k),
	},
});
Object.defineProperty(globalThis, "addEventListener", { configurable: true, value: (_: string, f: (e: { key: string | null }) => void) => void handlers.push(f) });
const drafts = await import("../src/client/drafts.ts");
const { enterSample, leaveSample } = await import("../src/client/org.ts");
const { requestDraft, takeDraftRequest } = await import("../src/client/draftRequest.ts");
const { currentDraft, storeDraft, undoChange } = await import("../src/shared/draftDoc.ts");
const { draftInputKey } = await import("../src/shared/results.ts");

const SAMPLE = SampleSchema.parse(JSON.parse(readFileSync(new URL("../src/data/sample.json", import.meta.url), "utf8")));
const [first, second] = SAMPLE.drafts.map((d) => d.draft);
assert.ok(first && second);
const OWN = { source: "manual" } as const;
const TRY = { source: "sample" } as const;
const key = (id: string) => `grants-app:draft:v1:${id}`;

test("自分の下書きは制度ごとに別のキーに置く。1 つが壊れていても、ほかの制度の下書きは読める", () => {
	saved.set(key("broken"), "{壊れた");
	assert.equal(drafts.ownDraftSlot("broken").get(), null);
	drafts.saveDraft(OWN, storeDraft(first, "k", "t"));
	drafts.saveDraft(OWN, storeDraft(second, "k", "t"));
	assert.deepEqual([...saved.keys()].sort(), [key("broken"), key(first.programId), key(second.programId)].sort());
	assert.equal(drafts.ownDraftSlot(first.programId).get()?.programId, first.programId);
});

test("下書きができたら、開いている画面 (おすすめ・制度の詳細) に知らせる", () => {
	let n = 0;
	const off = drafts.watchOwnDrafts(() => n++);
	drafts.saveDraft(OWN, storeDraft(first, "k", "t"));
	assert.equal(n, 1);
	off();
	drafts.saveDraft(OWN, storeDraft(first, "k", "t"));
	assert.equal(n, 1);
});

test("見本で作った下書きは別の場所に置き、見本をやめる・始め直すと消える。自分の下書きはそのまま", () => {
	const before = saved.get(key(first.programId));
	const late = storeDraft({ ...first, title: "見本で作った" }, "k", "t");
	enterSample(SAMPLE);
	drafts.saveDraft(TRY, late);
	assert.equal(drafts.sampleDraftsSlot.get()?.[first.programId]?.title.after.text, "見本で作った");
	enterSample(SAMPLE);
	assert.equal(drafts.sampleDraftsSlot.get(), null);
	drafts.saveDraft(TRY, late);
	leaveSample();
	assert.equal(saved.has("grants-app:sample-drafts:v1"), false);
	// やめた後に遅れて届いた見本の下書きは捨てる
	drafts.saveDraft(TRY, late);
	assert.equal(saved.has("grants-app:sample-drafts:v1"), false);
	assert.equal(saved.get(key(first.programId)), before);
});

test("保存できなかったら分かり、画面では使え、前に置いた下書きは消えない。空きができて保存し直せば直る", () => {
	const s = drafts.ownDraftSlot(second.programId);
	const before = saved.get(key(second.programId));
	const next = storeDraft({ ...second, title: "新しい題" }, "k", "t");
	full = true;
	drafts.saveDraft(OWN, next);
	assert.deepEqual([s.saved(), s.get()?.title.after.text], [false, "新しい題"]);
	assert.equal(saved.get(key(second.programId)), before);
	// 保存できていない下書きは、別のタブの書き込みで消さない
	for (const f of handlers) f({ key: key(second.programId) });
	assert.equal(s.get()?.title.after.text, "新しい題");
	full = false;
	drafts.saveDraft(OWN, { ...next });
	assert.equal(s.saved(), true);
	assert.notEqual(saved.get(key(second.programId)), before);
});

test("別のタブで作った下書きを読み直す", () => {
	assert.equal(drafts.ownDraftSlot("p9").get(), null);
	saved.set(key("p9"), JSON.stringify(storeDraft({ ...first, programId: "p9" }, "k", "t")));
	for (const f of handlers) f({ key: key("p9") });
	assert.equal(drafts.ownDraftSlot("p9").get()?.programId, "p9");
});

test("見本のはじめからある下書き: 1 件目は修正の往復の後、2 件目は作ったまま、無い制度は null。見本の団体の情報のままなら古くない", () => {
	const a = drafts.sampleDraft(SAMPLE, first.programId);
	assert.ok(a);
	assert.deepEqual(currentDraft(a), SAMPLE.revision.response.draft);
	assert.deepEqual(currentDraft(undoChange(a, a.turns[0]?.changed[0] ?? "", true)), first);
	const trial: Profile = { ...SAMPLE.profile, source: "sample" };
	assert.equal(a.input, draftInputKey(trial));
	assert.equal(drafts.sampleDraft(SAMPLE, second.programId)?.turns.length, 0);
	assert.equal(drafts.sampleDraft(SAMPLE, "none"), null);
});

test("draft の入力の鍵は、団体名が変わっても変わる (前後の空白は無視)", () => {
	const p = SAMPLE.profile;
	assert.notEqual(draftInputKey({ ...p, orgName: "別の名前" }), draftInputKey(p));
	assert.notEqual(draftInputKey({ ...p, need: "机" }), draftInputKey(p));
	assert.equal(draftInputKey({ ...p, orgName: ` ${p.orgName} ` }), draftInputKey(p));
});

test("「下書きを作る」を押した意図は、その制度で 1 回だけ。別の制度を開いたら消える", () => {
	requestDraft("p1");
	assert.equal(takeDraftRequest("p1"), true);
	assert.equal(takeDraftRequest("p1"), false);
	requestDraft("p1");
	assert.equal(takeDraftRequest("p2"), false);
	assert.equal(takeDraftRequest("p1"), false);
});
