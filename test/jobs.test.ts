import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Profile } from "../src/shared/profile.ts";
import { SampleSchema } from "../src/shared/sample.ts";

// ブラウザの偽物。読み込んだときに見るものがあるので、先に置いてから import() する
const saved = new Map<string, string>();
const place = { pathname: "/" };
const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
put("localStorage", {
	get length() {
		return saved.size;
	},
	key: (i: number) => [...saved.keys()][i] ?? null,
	getItem: (k: string) => saved.get(k) ?? null,
	setItem: (k: string, v: string) => void saved.set(k, v),
	removeItem: (k: string) => void saved.delete(k),
});
put("location", place);
put("history", { pushState: (_: unknown, __: string, to: string) => void (place.pathname = to) });
put("dispatchEvent", () => true);
put("scrollTo", () => undefined);
put("PopStateEvent", class {});
/** 手で終わらせる API。NDJSON の最後の 1 行だけを返す */
const calls: { path: string; body: string; signal: AbortSignal | undefined; end: (line: object) => Promise<void> }[] = [];
const settle = () => new Promise((r) => setTimeout(r, 5));
put(
	"fetch",
	(path: string, init: RequestInit) =>
		new Promise<Response>((ok) => {
			const end = async (line: object) => {
				ok(new Response(`${JSON.stringify(line)}\n`, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } }));
				await settle();
			};
			calls.push({ path, body: String(init.body), signal: init.signal ?? undefined, end });
		}),
);

const jobs = await import("../src/client/jobs.ts");
const { noticesFor } = await import("../src/client/notices.ts");
const { dropJobs } = await import("../src/client/call.ts");
const store = await import("../src/client/store.ts");
const results = await import("../src/client/results.ts");
const drafts = await import("../src/client/drafts.ts");
const { getPrep, isMyDraft, savePrep } = await import("../src/client/prep.ts");
const { adoptHp, enterSample, leaveSample } = await import("../src/client/org.ts");
const { eraseAll } = await import("../src/client/erase.ts");
const { storeDraft, currentDraft } = await import("../src/shared/draftDoc.ts");
const { prepChanges, writtenPrep } = await import("../src/shared/prep.ts");

const SAMPLE = SampleSchema.parse(JSON.parse(readFileSync(new URL("../src/data/sample.json", import.meta.url), "utf8")));
const OWN: Profile = { orgName: "自分の団体", hpUrl: null, answers: { pref: "熊本県" }, activities: "清掃", need: "道具", works: [], track: [], confirmed: [], source: "manual" };
const URL_ = "https://own.example/";
const first = SAMPLE.drafts[0]?.draft;
assert.ok(first);
const last = () => {
	const c = calls.at(-1);
	assert.ok(c);
	return c;
};
const result = (body: unknown) => ({ type: "result", body });
const texts = (at: Parameters<typeof noticesFor>[1], sample = false) => noticesFor(jobs.jobStatuses(), at, sample).map((n) => n.text);

beforeEach(() => {
	dropJobs();
	leaveSample();
	eraseAll();
	calls.length = 0;
	place.pathname = "/";
	store.setProfile(OWN);
});

test("おすすめ: ほかの画面を見ていても続き、終わったら結果を置いて知らせる。見たら知らせは消える", async () => {
	jobs.rankJob(OWN).start(OWN);
	assert.deepEqual(texts({ name: "plan" }), []);
	assert.deepEqual(texts({ name: "search" }), ["おすすめの制度を選んでいます"]);
	await last().end(result(SAMPLE.rank));
	assert.deepEqual(results.getStoredRank()?.rank.picks, SAMPLE.rank.picks);
	assert.deepEqual(texts({ name: "search" }), ["おすすめの制度を選びました"]);
	jobs.rankJob(OWN).seen();
	assert.deepEqual(texts({ name: "search" }), []);
});

test("失敗も、その画面を見るまで知らせる", async () => {
	jobs.rankJob(OWN).start(OWN);
	await last().end({ type: "error", error: "busy" });
	assert.deepEqual(texts({ name: "schedule" }), ["おすすめの制度を選べませんでした"]);
	assert.deepEqual(texts({ name: "plan" }), []);
});

test("読み取り: 入口で待っていれば、団体の情報に入れてその画面へ移る。ほかの画面なら、画面は替えずに知らせる", async () => {
	store.ownProfileSlot.set(null);
	jobs.startHp(URL_);
	await last().end(result(SAMPLE.readHp));
	assert.equal(store.getProfile().source, "hp");
	assert.equal(place.pathname, "/profile");

	// 読み取ったまま直していなければ、読み直しでも聞かない
	jobs.hpJob.seen();
	jobs.startHp(URL_);
	place.pathname = "/search";
	await last().end(result(SAMPLE.readHp));
	assert.equal(place.pathname, "/search");
	assert.equal(store.getProfile().source, "hp");
	assert.deepEqual(texts({ name: "search" }), ["ホームページを読み取りました"]);
	assert.deepEqual(texts({ name: "profile" }), []);
});

test("読み取り: 待つあいだに団体の情報を書き換えたら、黙って置き換えず、選ぶまで結果を取っておく", async () => {
	for (const at of ["/", "/search"]) {
		jobs.startHp(URL_);
		store.patchProfile({ need: `書き換えた ${at}` });
		place.pathname = at;
		await last().end(result(SAMPLE.readHp));
		assert.equal(store.getProfile().need, `書き換えた ${at}`);
		assert.equal(place.pathname, at);
		assert.equal(jobs.hpAsks(), true);
		// どの画面でも知らせ、画面を離れただけでは捨てない
		jobs.hpJob.seen();
		assert.deepEqual(texts({ name: "profile" }), ["ホームページを読み取りました"]);
		jobs.hpJob.drop();
		assert.deepEqual(texts({ name: "profile" }), []);
		assert.equal(store.getProfile().need, `書き換えた ${at}`);
	}
	jobs.startHp(URL_);
	store.patchProfile({ need: "もう一度" });
	await last().end(result(SAMPLE.readHp));
	jobs.acceptHp();
	assert.equal(store.getProfile().source, "hp");
	assert.equal(place.pathname, "/profile");
	assert.deepEqual(jobs.jobStatuses(), []);
});

test("読み取り: 入口で待っていて、手で直した所が失われるなら、入れずに入口で聞く。どちらを選んでも団体の情報の画面へ移る", async () => {
	// 手で入力した団体。待つあいだは何も書き換えない
	jobs.startHp(URL_);
	await last().end(result(SAMPLE.readHp));
	assert.deepEqual(store.getProfile(), OWN);
	assert.equal(place.pathname, "/");
	assert.equal(jobs.hpAsks(), true);
	// 入口では画面の中で聞くので、上の帯には出さない
	assert.deepEqual(texts({ name: "main" }), []);
	assert.deepEqual(texts({ name: "search" }), ["ホームページを読み取りました"]);
	jobs.keepOwn();
	assert.deepEqual(store.getProfile(), OWN);
	assert.equal(place.pathname, "/profile");
	assert.deepEqual(jobs.jobStatuses(), []);

	place.pathname = "/";
	jobs.startHp(URL_);
	await last().end(result(SAMPLE.readHp));
	jobs.acceptHp();
	assert.equal(store.getProfile().source, "hp");
	assert.equal(place.pathname, "/profile");

	// 読み取った文を直してから、同じホームページを読み直す
	store.patchProfile({ activities: "直した文" });
	place.pathname = "/";
	jobs.startHp(URL_);
	await last().end(result(SAMPLE.readHp));
	assert.equal(store.getProfile().activities, "直した文");
	assert.equal(jobs.hpAsks(), true);
});

test("読み取り: 見本を試していても、入口で「今の情報のまま使う」を押すと、見本でなく自分の団体の情報に戻る", async () => {
	enterSample(SAMPLE);
	jobs.startHp(URL_);
	await last().end(result(SAMPLE.readHp));
	assert.equal(jobs.hpAsks(), true);
	jobs.keepOwn();
	assert.deepEqual(store.getProfile(), OWN);
});

test("読み取り: 見本を見ているあいだに終わっても、見本のままにする。使うと自分の団体に替わる", async () => {
	store.ownProfileSlot.set(null);
	jobs.startHp(URL_);
	enterSample(SAMPLE);
	place.pathname = "/plan";
	await last().end(result(SAMPLE.readHp));
	assert.equal(store.getProfile().source, "sample");
	assert.equal(jobs.hpAsks(), false);
	jobs.acceptHp();
	assert.equal(store.getProfile().source, "hp");
});

test("見本と自分の団体の処理は混ざらない。見本をやめると見本の処理は止まり、自分の処理は続く", async () => {
	jobs.rankJob(OWN).start(OWN);
	const own = last();
	enterSample(SAMPLE);
	const p = store.getProfile();
	jobs.rankJob(p).start(p);
	const sample = last();
	assert.notEqual(own, sample);
	assert.equal(texts({ name: "search" }, true).length, 1);
	leaveSample();
	assert.equal(sample.signal?.aborted, true);
	assert.equal(own.signal?.aborted, false);
	await sample.end(result(SAMPLE.rank));
	assert.equal(results.sampleRankSlot.get(), null);
	await own.end(result(SAMPLE.rank));
	assert.ok(results.getStoredRank());
});

test("下書きは制度ごとに同時に作れる。修正は、送ったときの下書きに当てて置く", async () => {
	const other = SAMPLE.drafts[1]?.draft;
	assert.ok(other);
	for (const d of [first, other]) jobs.draftJobs(OWN, d.programId).create.start({ profile: OWN, programId: d.programId, prep: [] });
	assert.equal(calls.length, 2);
	assert.equal(texts({ name: "plan" }).length, 2);
	assert.equal(texts({ name: "draft", id: first.programId }).length, 1);
	const { model, fallback } = SAMPLE.revision.response;
	await calls[0]?.end(result({ draft: first, reply: null, changes: [], ask: null, model, fallback }));
	const made = drafts.ownDraftSlot(first.programId).get();
	assert.ok(made);
	assert.equal(currentDraft(made).title, first.title);
	assert.equal(drafts.ownDraftSlot(other.programId).get(), null);
	assert.deepEqual(texts({ name: "plan" }).sort(), ["応募書類の下書きができました", "応募書類の下書きを作っています"]);
});

test("保存した情報を削除すると、裏の処理も止まり、後から結果が書き戻されない", async () => {
	jobs.rankJob(OWN).start(OWN);
	jobs.draftJobs(OWN, first.programId).revise.start({ profile: OWN, draft: storeDraft(first, "k", "t"), instruction: "簡潔に", material: undefined, typed: "簡潔に", items: [], prep: [], reflects: null });
	jobs.startHp(URL_);
	const before = [...calls];
	assert.equal(eraseAll(), true);
	assert.ok(before.every((c) => c.signal?.aborted));
	for (const c of before) await c.end(result(SAMPLE.rank));
	assert.deepEqual([...saved.keys()], []);
	assert.deepEqual(jobs.jobStatuses(), []);
});

test("準備することへの入力: 作るときに渡し、できた下書きに反映済みとして残す。作っている途中に書いた分は残らない", async () => {
	const id = first.programId;
	savePrep(OWN, id, "体制を決める", " 当番2人で行います ");
	jobs.draftJobs(OWN, id).create.start({ profile: OWN, programId: id, prep: writtenPrep(getPrep(OWN, id)) });
	assert.deepEqual(JSON.parse(last().body).prep, [{ item: "体制を決める", text: "当番2人で行います" }]);
	savePrep(OWN, id, "置き場所を決める", "調理室");
	await last().end(result({ draft: first, model: "m", fallback: false }));
	const made = drafts.ownDraftSlot(id).get();
	assert.ok(made);
	assert.deepEqual(prepChanges(getPrep(OWN, id), made.prep ?? []), [{ item: "置き場所を決める", text: "調理室", before: "" }]);
});

test("入力を下書きに反映する: 成功したら反映済み。中止・失敗では未反映のまま。動いているあいだと、反映するものが無いときは呼ばない", async () => {
	const id = first.programId;
	drafts.saveDraft(OWN, { ...storeDraft(first, "k", "t"), prep: [{ item: "a", text: "前の内容" }] });
	const draft = () => {
		const d = drafts.ownDraftSlot(id).get();
		assert.ok(d);
		return d;
	};
	const waiting = () => prepChanges(getPrep(OWN, id), draft().prep ?? []).length;
	savePrep(OWN, id, "a", "前の内容");
	jobs.reflectPrep(OWN, draft());
	assert.equal(calls.length, 0);

	savePrep(OWN, id, "a", "");
	savePrep(OWN, id, "b", "足した内容");
	const { revise } = jobs.draftJobs(OWN, id);
	jobs.reflectPrep(OWN, draft());
	jobs.reflectPrep(OWN, draft());
	assert.equal(calls.length, 1);
	assert.deepEqual(JSON.parse(last().body).prep, [
		{ item: "b", text: "足した内容", before: "" },
		{ item: "a", text: "", before: "前の内容" },
	]);
	revise.cancel();
	assert.equal(waiting(), 2);
	jobs.reflectPrep(OWN, draft());
	await last().end({ type: "error", error: "busy" });
	assert.equal(waiting(), 2);
	assert.equal(draft().turns.length, 0);

	jobs.reflectPrep(OWN, draft());
	await last().end(result({ draft: first, reply: "反映しました", changes: [], ask: "", model: "m", fallback: false }));
	assert.equal(waiting(), 0);
	assert.match(draft().turns[0]?.instruction ?? "", /^「おすすめの制度」の画面で入力した「応募までに準備すること」の内容を、下書きに反映/);

	// ふつうの修正では、今の入力を渡すが、反映済みにはしない
	savePrep(OWN, id, "b", "直した内容");
	revise.start({ profile: OWN, draft: draft(), instruction: "簡潔に", material: undefined, typed: "簡潔に", items: [], prep: writtenPrep(getPrep(OWN, id)), reflects: null });
	assert.deepEqual(JSON.parse(last().body).prep, [{ item: "b", text: "直した内容" }]);
	await last().end(result({ draft: first, reply: "", changes: [], ask: "", model: "m", fallback: false }));
	assert.equal(waiting(), 1);
	// 作っている途中も始めない
	jobs.draftJobs(OWN, id).create.start({ profile: OWN, programId: id, prep: [] });
	const n = calls.length;
	jobs.reflectPrep(OWN, draft());
	assert.equal(calls.length, n);
});

test("団体が替わったら、前の団体の下書きに反映しない。戻せばまた反映でき、手入力で作った下書きは、読み取った後も同じ団体のもの", async () => {
	const id = first.programId;
	const made = () => {
		const d = drafts.ownDraftSlot(id).get();
		assert.ok(d);
		return d;
	};
	savePrep(OWN, id, "a", "手入力のときの内容");
	jobs.draftJobs(OWN, id).create.start({ profile: OWN, programId: id, prep: writtenPrep(getPrep(OWN, id)) });
	const creating = last();
	adoptHp(SAMPLE.readHp, "https://a.example/");
	// 作っている途中でホームページを読み取っても、できた下書きは同じ団体のもの
	await creating.end(result({ draft: first, model: "m", fallback: false }));
	const a = store.getProfile();
	assert.equal(isMyDraft(a, made()), true);
	assert.deepEqual(prepChanges(getPrep(a, id), made().prep ?? []), []);

	adoptHp(SAMPLE.readHp, "https://b.example/");
	const b = store.getProfile();
	assert.equal(isMyDraft(b, made()), false);
	savePrep(b, id, "a", "別の団体の内容");
	const n = calls.length;
	jobs.reflectPrep(b, made());
	assert.equal(calls.length, n);

	adoptHp(SAMPLE.readHp, "https://www.a.example/index.html");
	const back = store.getProfile();
	savePrep(back, id, "b", "足した内容");
	jobs.reflectPrep(back, made());
	assert.equal(calls.length, n + 1);
	assert.deepEqual(JSON.parse(last().body).prep, [
		{ item: "b", text: "足した内容", before: "" },
		{ item: "a", text: "手入力のときの内容" },
	]);
	await last().end(result({ draft: first, reply: "", changes: [], ask: "", model: "m", fallback: false }));
	assert.equal(made().org, "hp a.example");
	assert.deepEqual(prepChanges(getPrep(back, id), made().prep ?? []), []);
});
