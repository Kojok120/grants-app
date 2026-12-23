import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { orgKey, type Profile } from "../src/shared/profile.ts";
import { DraftRequestSchema, LIMITS } from "../src/shared/api.ts";
import { FROM_LABELS, StoredDraftSchema, storeDraft } from "../src/shared/draftDoc.ts";
import { handOverPrep, isDraftOf, prepChanges, prepNote, prepRequest, prepRows, reflectInstruction, setPrepText, StoredPrepSchema, writtenPrep } from "../src/shared/prep.ts";
import { draftInputKey, rankInputKey } from "../src/shared/results.ts";
import { SampleSchema } from "../src/shared/sample.ts";

// localStorage の偽物。読み込んだときに見るので、先に置いてから import() する
const saved = new Map<string, string>();
const handlers: ((e: { key: string | null }) => void)[] = [];
const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, value });
put("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
put("addEventListener", (type: string, f: (e: { key: string | null }) => void) => void (type === "storage" && handlers.push(f)));
const { getPrep, ownPrepSlot, samplePrepSlot, savePrep } = await import("../src/client/prep.ts");
const { adoptHp, enterSample, leaveSample } = await import("../src/client/org.ts");
const { commitAnswers, holdAnswers } = await import("../src/client/pendingAnswers.ts");
const { forgetAll } = await import("../src/client/slot.ts");
const store = await import("../src/client/store.ts");

const SAMPLE = SampleSchema.parse(JSON.parse(readFileSync(new URL("../src/data/sample.json", import.meta.url), "utf8")));
const OWN: Profile = { orgName: "自分の団体", hpUrl: null, answers: { pref: "熊本県" }, activities: "清掃", need: "道具", works: [], track: [], confirmed: [], source: "manual" };
const TRY = { source: "sample", hpUrl: null } as const;
const e = (item: string, text: string) => ({ item, text });

beforeEach(() => {
	commitAnswers();
	leaveSample();
	ownPrepSlot.set(null);
	store.setProfile(OWN);
});

test("反映していない入力: 足した・直した・消したを見分ける。前後の空白だけの違いと、空白だけの入力は数えない", () => {
	const applied = [e("a", "同じ"), e("b", "前"), e("c", "消す"), e("d", "空白にする")];
	const now = [e("a", " 同じ\n"), e("b", "後"), e("d", "  "), e("new", "足す"), e("blank", " ")];
	assert.deepEqual(prepChanges(now, applied), [
		{ item: "b", text: "後", before: "前" },
		{ item: "new", text: "足す", before: "" },
		{ item: "c", text: "", before: "消す" },
		{ item: "d", text: "", before: "空白にする" },
	]);
	assert.deepEqual(prepChanges([e("a", "同じ")], [e("a", "同じ")]), []);
	assert.deepEqual(prepChanges([], []), []);
});

test("並べ方: 選び直して項目の文が変わっても、書いた内容は今の項目の後に残る。書いていない前の項目は出さない", () => {
	const entries = [e("前の項目", "書いた内容"), e("今の2", "今の内容"), e("前の空", "")];
	assert.deepEqual(prepRows(["今の1", "今の2", "今の1"], entries), [e("今の1", ""), e("今の2", "今の内容"), e("前の項目", "書いた内容")]);
	// 開いている前の項目は、空にしても同じ所に残る
	const opened = [e("前の1", ""), e("前の2", "x")];
	assert.deepEqual(prepRows([], opened, ["前の1"]), opened);
	assert.deepEqual(prepRows([], opened), [e("前の2", "x")]);
});

test("書き換え: 並びを変えない。空にしたものは、次にほかの項目を書いたときに捨てる", () => {
	const list = [e("a", "1"), e("b", "2")];
	const cleared = setPrepText(list, "a", "");
	assert.deepEqual(cleared, [e("a", ""), e("b", "2")]);
	assert.deepEqual(setPrepText(cleared, "a", "3"), [e("a", "3"), e("b", "2")]);
	assert.deepEqual(setPrepText(cleared, "c", "4"), [e("b", "2"), e("c", "4")]);
	assert.deepEqual(writtenPrep([e("a", " 1 "), e("b", " ")]), [e("a", "1")]);
});

test("API に送る形: 反映するものだけに before を付ける。長い項目の文は切る。何も無ければ項目ごと付けない", () => {
	const now = [e("a", "同じ"), e("あ".repeat(400), "足す")];
	const { prep } = prepRequest(now, prepChanges(now, [e("a", "同じ"), e("c", "消す")]));
	assert.deepEqual(prep, [{ item: "あ".repeat(LIMITS.prepItem), text: "足す", before: "" }, { item: "c", text: "", before: "消す" }, e("a", "同じ")]);
	assert.ok(DraftRequestSchema.safeParse({ programId: "p", answers: {}, activities: "", need: "", prep }).success);
	assert.deepEqual(prepRequest([e("a", " ")]), {});
});

test("依頼の文: 足した・直したと、消したで変わる。照合で事実として通るので、項目の文と内容を入れない", () => {
	const add = { item: "100万円の使い道", text: "冷蔵庫", before: "" };
	const cut = { item: "山田財団との連携", text: "", before: "28万円" };
	assert.match(reflectInstruction([add]), /^「おすすめの制度」の画面で入力した「応募までに準備すること」の内容を、下書きに反映してください。$/);
	assert.match(reflectInstruction([cut]), /^「応募までに準備すること」から消した内容を、下書きから除いてください。$/);
	assert.equal(reflectInstruction([add, cut]).split("\n").length, 2);
	assert.doesNotMatch(reflectInstruction([add, cut]), /100|山田|冷蔵庫|28/);
});

test("欄の下の文: 下書きの有無・作れるか・作っている途中で、できないことを書かない", () => {
	const s = { hasDraft: false, mine: true, canDraft: true, creating: false };
	assert.equal(prepNote(s), "入力した内容は自動で保存され、応募書類の下書きに使われます。");
	assert.equal(prepNote({ ...s, hasDraft: true, canDraft: false }), "入力した内容は自動で保存されます。応募書類の下書きに使うには、「入力を下書きに反映する」を押してください。");
	assert.equal(prepNote({ ...s, hasDraft: true, mine: false }), "入力した内容は自動で保存されます。", "前の団体の下書きには反映できないので、ボタンを案内しない");
	assert.equal(prepNote({ ...s, canDraft: false }), "入力した内容は自動で保存されます。");
	assert.equal(prepNote({ ...s, creating: true }), "入力した内容は自動で保存されます。");
});

test("前の形の保存データ: 反映済みの入力を持たない下書きも読め、書いた内容は全部、未反映になる。出典の名前がある", () => {
	const draft = SAMPLE.drafts[0]?.draft;
	assert.ok(draft);
	const old = StoredDraftSchema.parse(JSON.parse(JSON.stringify(storeDraft(draft, "k", "t"))));
	assert.equal(old.prep, undefined);
	assert.equal(prepChanges([e("a", "1")], old.prep ?? []).length, 1);
	assert.deepEqual(StoredDraftSchema.parse({ ...old, prep: [e("a", "1")] }).prep, [e("a", "1")]);
	assert.equal(StoredPrepSchema.safeParse({ orgs: { manual: { p1: [{ item: "a" }] } } }).success, false);
	assert.equal(FROM_LABELS.prep, "応募までに準備すること");
});

test("置き場所: 制度ごと。見本と自分の分は混ざらず、見本をやめる・始め直すと見本の分だけ消える", () => {
	savePrep(OWN, "p1", "a", "自分");
	savePrep(OWN, "p2", "a", "別の制度");
	enterSample(SAMPLE);
	assert.deepEqual(getPrep(TRY, "p1"), []);
	savePrep(TRY, "p1", "a", "見本");
	assert.deepEqual([getPrep(TRY, "p1"), getPrep(OWN, "p1")], [[e("a", "見本")], [e("a", "自分")]]);
	enterSample(SAMPLE);
	assert.equal(samplePrepSlot.get(), null);
	savePrep(TRY, "p1", "a", "見本");
	leaveSample();
	assert.equal(saved.has("grants-app:sample-prep:v1"), false);
	// やめた後に遅れて届いた見本の入力は捨てる
	savePrep(TRY, "p1", "a", "遅れた");
	assert.equal(samplePrepSlot.get(), null);
	assert.deepEqual(JSON.parse(saved.get("grants-app:prep:v1") ?? ""), { orgs: { manual: { p1: [e("a", "自分")], p2: [e("a", "別の制度")] } } });
});

/** ホームページを読み取って、その団体に替える */
const read = (url: string): Profile => {
	adoptHp(SAMPLE.readHp, url);
	return store.getProfile();
};

test("団体ごと: A から B に替えると A の内容は出ず、A に戻すとまた出る。B で同じ項目に書いても A の分は変わらない", () => {
	store.ownProfileSlot.set(null);
	savePrep(read("https://a.example/"), "p1", "a", "Aの内容");
	const b = read("https://b.example/");
	assert.deepEqual(getPrep(b, "p1"), []);
	savePrep(b, "p1", "a", "Bの内容");
	// http・www・末尾の書き方の違いは、同じホームページとみなす
	assert.deepEqual(getPrep(read("http://www.a.example/index.html"), "p1"), [e("a", "Aの内容")]);
	assert.deepEqual(getPrep(read("https://b.example"), "p1"), [e("a", "Bの内容")]);
	// 同じホストでも、パスが違えば別の団体
	assert.deepEqual(getPrep(read("https://b.example/other"), "p1"), []);
});

test("手入力の団体がホームページを読み取ると、書いた内容を引き継ぐ。その後に別の団体へ替えると、そちらには出ない", () => {
	savePrep(OWN, "p1", "a", "手入力");
	const a = read("https://a.example/");
	assert.deepEqual(getPrep(a, "p1"), [e("a", "手入力")]);
	assert.deepEqual(getPrep(OWN, "p1"), []);
	assert.deepEqual(getPrep(read("https://b.example/"), "p1"), []);
	assert.deepEqual(getPrep(read("https://a.example/"), "p1"), [e("a", "手入力")]);
});

test("引き継ぎ: 読み取った側に同じ項目があれば、そちらを残して、無い項目だけを足す。ほかの団体の分は変えない", () => {
	const to = "hp a.example";
	const b = { p1: [e("a", "Bの内容")] };
	const got = handOverPrep({ orgs: { manual: { p1: [e("a", "手入力"), e("b", "足す"), e("空", " ")], p2: [e("c", "別の制度")] }, [to]: { p1: [e("a", "読み取った側"), e("b", "")] }, "hp b.example": b } }, to);
	assert.deepEqual(got, { orgs: { [to]: { p1: [e("a", "読み取った側"), e("b", "足す")], p2: [e("c", "別の制度")] }, "hp b.example": b }, manualIs: to });
	assert.deepEqual(handOverPrep(null, to), { orgs: { [to]: {} }, manualIs: to });
});

test("下書きが今の団体のものか: 団体の鍵で見分ける。鍵の無い前の下書きは、手入力ならその団体、ホームページの団体なら団体名が同じときだけ", () => {
	const a: Profile = { ...OWN, source: "hp", hpUrl: "https://a.example/" };
	const b: Profile = { ...a, hpUrl: "https://b.example/" };
	const input = draftInputKey(a);
	assert.equal(isDraftOf({ org: orgKey(a), input }, { ...a, orgName: "直した名前" }, null), true);
	assert.equal(isDraftOf({ org: orgKey(a), input }, b, null), false, "団体名が同じでも、ホームページが違えば別の団体");
	assert.equal(isDraftOf({ org: "manual", input }, a, null), false);
	assert.equal(isDraftOf({ org: "manual", input }, a, { orgs: {}, manualIs: orgKey(a) }), true);
	assert.equal(isDraftOf({ org: "manual", input }, b, { orgs: {}, manualIs: orgKey(a) }), false);
	assert.equal(isDraftOf({ input }, a, null), true);
	assert.equal(isDraftOf({ input }, { ...b, orgName: "別の団体" }, null), false);
	const unnamed = { ...a, orgName: null };
	assert.equal(isDraftOf({ input: draftInputKey(unnamed) }, { ...unnamed }, null), false, "団体名が無ければ、同じ団体と言えない");
	assert.equal(isDraftOf({ input: "壊れた" }, OWN, null), true);
	assert.equal(isDraftOf({ input: "壊れた" }, { ...OWN, source: "sample" }, null), true);
});

test("別のタブで書いた内容を読み直してから足す", () => {
	savePrep(OWN, "p1", "a", "1");
	saved.set("grants-app:prep:v1", JSON.stringify({ orgs: { manual: { p1: [e("a", "1"), e("b", "別のタブ")] } } }));
	for (const f of handlers) f({ key: "grants-app:prep:v1" });
	savePrep(OWN, "p1", "c", "3");
	assert.deepEqual(getPrep(OWN, "p1").map((x) => x.item), ["a", "b", "c"]);
});

test("判定の項目の答え: 閉じるまで団体の情報は変わらない。閉じた項目だけ入り、画面を離れると残りも入る", () => {
	const before = rankInputKey(store.getProfile());
	holdAnswers({ can_advance_money: false });
	holdAnswers({ members: 8 });
	assert.equal(rankInputKey(store.getProfile()), before);
	commitAnswers("can_advance_money");
	assert.deepEqual(store.getProfile().answers, { pref: "熊本県", can_advance_money: false });
	commitAnswers();
	assert.equal(store.getProfile().answers.members, 8);
	// 選んでから未入力に戻した・変えなかったときは、団体の情報を書き換えない
	const same = store.getProfile();
	holdAnswers({ invested: null, members: 8 });
	commitAnswers();
	assert.equal(store.getProfile(), same);
});

test("判定の項目の答え: 預かっているあいだに見本をやめた・情報を消したときは、別の団体に入れない・書き戻さない", () => {
	enterSample(SAMPLE);
	holdAnswers({ can_advance_money: true });
	leaveSample();
	commitAnswers();
	assert.deepEqual(store.getProfile(), OWN);
	holdAnswers({ can_advance_money: true });
	saved.clear();
	forgetAll();
	commitAnswers();
	assert.equal(saved.size, 0);
});
