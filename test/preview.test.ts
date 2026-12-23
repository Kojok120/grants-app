import { test } from "node:test";
import assert from "node:assert/strict";
import { HP_FIELD_KEYS, SECTION_KEYS, type DraftRequest, type HpFieldKey, type Progress } from "../src/shared/api.ts";
import { buildDraft, buildSources, type DraftOutput } from "../worker/lib/draft.ts";
import { verifyHp, type HpOutput, type Page } from "../worker/lib/hp.ts";
import { draftPreview, EMPTY_RANK, hpPreview, rankPreview } from "../worker/lib/preview.ts";
import { JsonProgress, rankWriting, scanJson, watchModel, type Preview } from "../worker/lib/progress.ts";
import { groupWinners, peerGroups, verifyPeers, verifyRank, verifySkips, winnerCopyCheck, type RankOutput, type Winner } from "../worker/lib/rank.ts";
import { program } from "./fixtures.ts";

/** 先頭から n 文字で切った書きかけの出力ごとに、中身を作る (1 文字ずつ全部の切れ目) */
function everyCut<P>(text: string, preview: Preview<P>, check: (p: P, n: number) => void): void {
	for (let n = 0; n <= text.length; n++) {
		const s = scanJson(text.slice(0, n), [], preview.keep);
		check(s.version === 0 ? preview.empty : preview.build(s), n);
	}
}

// ---------- 書きかけの JSON から閉じた要素を取り出す ----------

const ITEMS = [{ id: "a", text: '括弧 } ] と引用符 " と \\ を含む' }, { id: "b", text: "絵文字 🍙 と改行\nを含む" }, 42, "文字列の要素", null, true, { id: "c", list: [1, [2, 3], { x: "]" }] }];

test("閉じた要素の取り出し: どこで切れても、閉じた要素だけを書いた順に、元の値のとおり取り出す", () => {
	const text = JSON.stringify({ title: "題 { [", items: ITEMS, tail: [] });
	const whole = JSON.parse(text);
	for (let n = 0; n <= text.length; n++) {
		const s = scanJson(text.slice(0, n), [], ["items/*", "title"]);
		const k = s.count("items/*");
		assert.deepEqual(s.elements("items/*"), whole.items.slice(0, k), `先頭 ${n} 文字`);
		assert.deepEqual(s.elements("title"), n >= text.indexOf(',"items"') ? ["題 { ["] : []);
		assert.equal(s.version, k + s.elements("title").length);
	}
	// 字下げした JSON・何度に分けて渡しても同じ
	const pretty = JSON.stringify({ items: ITEMS }, null, 2);
	const s = new JsonProgress(new Set(), new Set(["items/*"]));
	for (let i = 0; i < pretty.length; i += 3) s.feed(pretty.slice(i, i + 3));
	assert.deepEqual(s.elements("items/*"), ITEMS);
	assert.deepEqual(scanJson(pretty).elements("items/*"), [], "keep に挙げない場所は取り出さない");
});

// ---------- read-hp ----------

const URL0 = "https://example-npo.jp/";
const PAGES: Page[] = [
	{ url: URL0, title: "トップ", text: "特定非営利活動法人よりみち食堂ネット（架空）\n所在地 岡山県倉敷市中央1-2-3\n設立 2025年4月\n会員数 8名\nこども食堂を月2回開いています。2024年に公民館と連携しました。" },
	{ url: `${URL0}about/`, title: "団体について", text: "学習支援の教室を毎週土曜に開いています。" },
];
const F = (key: HpFieldKey, value: string, quote: string, extra: Partial<HpOutput["fields"][number]> = {}): HpOutput["fields"][number] => ({ key, found: true, value, url: URL0, quote, note: "", inferred: false, ...extra });
const HP_OUT: HpOutput = {
	fields: [
		F("orgName", "特定非営利活動法人よりみち食堂ネット", "特定非営利活動法人よりみち食堂ネット"),
		F("legal_form", "特定非営利活動法人", "特定非営利活動法人よりみち食堂ネット"),
		F("pref", "岡山県", "ページに無い引用 } です"),
		F("pref", "岡山県", "所在地 岡山県倉敷市"),
		F("founded", "2025-05", "設立 2025年4月"),
		F("members", "8", "会員数 8名"),
		F("employees", "", "", { found: false, note: "記載なし" }),
	],
	summary: { text: "倉敷市でこども食堂を開いている", quotes: [{ quote: "こども食堂を月2回開いています", url: URL0 }] },
	need: { text: "", quotes: [] },
	activities: [
		{ name: "こども食堂", what: "月2回の食事", stage: "実施中", url: URL0, quote: "こども食堂を月2回開いています", target: true },
		{ name: "架空の事業", what: "ページに無い", stage: "", url: URL0, quote: "ページに無い事業の引用です", target: false },
		{ name: "学習支援", what: "毎週土曜の教室", stage: "実施中", url: URL0, quote: "学習支援の教室を毎週土曜に開いています", target: true },
	],
	track: [
		{ text: "2023年に公民館と連携", quote: "2024年に公民館と連携しました", url: URL0 },
		{ text: "2024年に公民館と連携", quote: "2024年に公民館と連携しました", url: URL0 },
	],
};

test("read-hp の途中の中身: 書き終えた項目・事業・実績を最後と同じ照合にかけ、最後に捨てるものは一度も出さない", () => {
	const text = JSON.stringify(HP_OUT);
	const final = verifyHp(HP_OUT, PAGES);
	const preview = hpPreview(PAGES);
	let sawPref = false;
	everyCut(text, preview, (p, n) => {
		for (const k of HP_FIELD_KEYS) {
			const v = p.fields[k];
			if (v !== null && v !== undefined) assert.deepEqual(v, final.fields[k], `${n}: ${k}`);
			if (k === "pref" && v) sawPref = true;
		}
		assert.deepEqual(p.activities, final.activities.slice(0, p.activities.length), `${n}: 事業`);
		assert.deepEqual(p.track, final.track.slice(0, p.track.length), `${n}: 実績`);
		assert.ok(!JSON.stringify(p).includes("ページに無い"), `${n}: 引用がページに無いものは出さない`);
		assert.ok(!JSON.stringify(p).includes("2023年"), `${n}: 数字が引用に無い実績は出さない`);
	});
	assert.ok(sawPref, "後から書かれた正しい所在地は出る");
	const end = preview.build(scanJson(text, [], preview.keep));
	assert.deepEqual(end, {
		fields: { orgName: final.fields.orgName, legal_form: final.fields.legal_form, pref: final.fields.pref, founded: null, employees: null, members: final.fields.members },
		activities: final.activities,
		track: final.track,
	});
	assert.equal(end.fields.founded, null, "値が引用と合わない項目は、書き終えていても null");
	assert.equal("active_since" in end.fields, false, "書いていない項目は入れない");
});

// ---------- rank ----------

const PROGRAMS = [program("p1"), program("p2"), program("p3", { kind: "賞" }), program("p4")];
const win = (wid: string, program_id: string, project: string, org = `団体${wid}`): Winner => ({ wid, program_id, year: 2024, round: "2024年度", org, org_type: "NPO法人", pref: "岡山県", project, summary: "", source_url: `https://example.org/r/${wid}` });
const WINNERS = [win("W1", "p1", "地域の子どもに食事と学びの場を出す取り組みを長く続けている"), win("W2", "p2", "高齢者の見守り"), win("W3", "p3", "学習支援の教室を運営")];
const CANDIDATES = new Map(PROGRAMS.map((p) => [p.id, p]));
const GROUPS = peerGroups(PROGRAMS, groupWinners(WINNERS));
const SHOWN = groupWinners(WINNERS);
const PEER_POOL = new Map(GROUPS.map((g) => [g.gid, g]));
const RANK_INPUT = { candidates: CANDIDATES, shown: SHOWN, peerPool: PEER_POOL, byId: CANDIDATES, copied: winnerCopyCheck(SHOWN, PEER_POOL, CANDIDATES.values(), []) };
const RANK_OUT: RankOutput = {
	picks: [
		{ id: "p1", reasons: ["この制度はこども食堂の運営と合います。", "締切が目前です", "教材の費用にも検討できます"], lacking: ["食材の寄付の記録"], cases: [{ wid: "W1", what: "子どもの食事の場", similarity: "食堂" }] },
		{ id: "no-such", reasons: ["候補に無い制度です"], lacking: [], cases: [] },
		{ id: "p2", reasons: ["まだ検討の余地がある"], lacking: [], cases: [] },
		{ id: "p3", reasons: ["この賞は学習支援を対象にしています"], lacking: [], cases: [] },
		{ id: "p1", reasons: ["重複です"], lacking: [], cases: [] },
	],
	skips: [
		{ id: "p1", reason: "勧める制度に入っています" },
		{ id: "p2", reason: "この制度のテーマは、団体の事業と合いません。" },
		{ id: "p4", reason: "本日が締切のため見送りです" },
		{ id: "p4", reason: "団体の体制と合うか確認が必要です" },
	],
	peers: [
		{ gid: "W1", what: "地域の子どもに食事と学びの場を出す取り組み" },
		{ gid: "W3", what: "学習支援の教室" },
		{ gid: "W9", what: "渡していない団体" },
	],
};

test("rank の途中の中身: 勧める制度・見送り・類似する団体を最後と同じ照合にかけ、最後に捨てるものは一度も出さない。勧める制度は id と理由だけ", () => {
	const text = JSON.stringify(RANK_OUT);
	const picks = verifyRank(RANK_OUT, CANDIDATES, RANK_INPUT.shown, RANK_INPUT.copied).picks;
	const skips = verifySkips(RANK_OUT.skips, CANDIDATES, new Set(picks.map((p) => p.id)), RANK_INPUT.copied).skips;
	const peers = verifyPeers(RANK_OUT.peers, RANK_INPUT.peerPool, CANDIDATES).peers;
	const finalPicks = picks.map((p) => ({ id: p.id, reasons: p.reasons }));
	assert.deepEqual(finalPicks, [
		{ id: "p1", reasons: ["こども食堂の運営と合います"] },
		{ id: "p3", reasons: ["この賞は学習支援を対象にしています"] },
	]);
	const preview = rankPreview(RANK_INPUT);
	const seen = new Set<number>();
	everyCut(text, preview, (p, n) => {
		assert.deepEqual(p.picks, finalPicks.slice(0, p.picks.length), `${n}: 勧める制度`);
		assert.deepEqual(p.skips, skips.slice(0, p.skips.length), `${n}: 見送り`);
		assert.deepEqual(p.peers, peers.slice(0, p.peers.length), `${n}: 類似する団体`);
		assert.ok(p.picks.every((x) => Object.keys(x).join() === "id,reasons"), "不足している情報と事例は流さない");
		seen.add(p.picks.length + p.skips.length + p.peers.length);
	});
	assert.deepEqual(skips.map((s) => s.id), ["p2"]);
	assert.deepEqual(peers.map((p) => p.org), ["団体W3"], "採択先の元の文の写しは捨てる");
	assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4], "1 つずつ増える");
});

// ---------- draft ----------

const REQ: DraftRequest = { programId: "p1", orgName: "NPO法人よりみち食堂ネット（架空）", answers: { pref: "岡山県" }, activities: "倉敷市の公民館で、月2回のこども食堂を開いている。", need: "冷蔵庫" };
const SRC = buildSources(REQ, program("p1"), "2026-12-22");
const para = (t: string, extra: Partial<DraftOutput["sections"][number]["paragraphs"][number]> = {}) => ({ text: t, quotes: [], names: [], kind: "plan" as const, ...extra });
const DRAFT_OUT: DraftOutput = {
	title: "地域の子どもの食事を支える冷蔵庫",
	summary: "倉敷市で月2回のこども食堂を開いています。",
	sections: [
		// モデルはスキーマの順 (段落 → key) に書く
		{ paragraphs: [para("倉敷市の公民館で、月2回のこども食堂を開いています。", { kind: "fact", quotes: ["月2回のこども食堂"] }), para("利用者は【利用者数】人です。", { kind: "blank" })], key: "overview" },
		{ paragraphs: [para("参加者は 120 人に増えました。", { kind: "fact" })], key: "problem" },
		{ paragraphs: [para("2 度目の概要は使わない")], key: "overview" },
		...SECTION_KEYS.slice(2).map((key) => ({ paragraphs: [para(`${key} の段落`)], key })),
	],
	questions: [{ q: "利用者は何人ですか", why: "概要", section: "overview" }],
	notes: [],
};

test("draft の途中の中身: 題・サマリーと、閉じた節だけ。節の段落は最後の組み立てと同じ (印も付く)", () => {
	const text = JSON.stringify(DRAFT_OUT);
	const final = buildDraft(DRAFT_OUT, "p1", SRC);
	const preview = draftPreview(SRC);
	let sections = 0;
	everyCut(text, preview, (p, n) => {
		if (p.title !== null) assert.equal(p.title, final.title);
		if (p.summary !== null) assert.equal(p.summary, final.summary);
		for (const s of p.sections) assert.deepEqual(s, final.sections.find((x) => x.key === s.key), `${n}: ${s.key}`);
		assert.deepEqual(p.sections.map((s) => s.key), SECTION_KEYS.filter((k) => p.sections.some((s) => s.key === k)), "決まった順");
		assert.ok(!JSON.stringify(p).includes("2 度目の概要"), "同じ節の 2 度目は出さない");
		sections = Math.max(sections, p.sections.length);
		if (n < text.indexOf('"key":"problem"}') + '"key":"problem"}'.length) assert.ok(!p.sections.some((s) => s.key === "problem"), `${n}: 書いている節は出さない (節の key が閉じるまで)`);
	});
	assert.equal(sections, 7);
	assert.deepEqual(final.sections[1]?.paragraphs[0]?.flags.numbers, ["120"], "入力に無い数字の印は途中でも付く");
	const before = draftPreview(SRC).build(scanJson(text.slice(0, text.indexOf('"summary"')), [], ["title", "summary", "sections/*"]));
	assert.deepEqual(before, { title: final.title, summary: null, sections: [] });
});

// ---------- モデルの途中の出力から、進み具合と中身へ ----------

test("答え直し (fallback): 考え始めたら中身を空に戻し、新しい答えで数え直す。照合の段階には最後の中身を付ける", () => {
	const got: { p: Progress; picks: number }[] = [];
	const watch = watchModel((p, prov) => got.push({ p, picks: prov.picks.length }), (s) => rankWriting(s, 8), rankPreview(RANK_INPUT));
	const text = JSON.stringify(RANK_OUT);
	const afterTwo = text.indexOf('{"id":"p1","reasons":["重複');
	watch.onPiece({ type: "thinking" });
	watch.onPiece({ type: "text_start" });
	for (let i = 0; i < afterTwo; i += 7) watch.onPiece({ type: "text", delta: text.slice(i, Math.min(i + 7, afterTwo)) });
	assert.equal(got.at(-1)?.picks, 2);
	// 断られて別のモデルが答え直す
	watch.onPiece({ type: "thinking" });
	assert.deepEqual(got.at(-1), { p: { stage: "thinking" }, picks: 0 });
	assert.deepEqual(watch.provisional(), EMPTY_RANK);
	watch.onPiece({ type: "text_start" });
	assert.equal(got.at(-1)?.picks, 0);
	const other = JSON.stringify({ picks: [RANK_OUT.picks[3]], skips: [], peers: [] });
	watch.onPiece({ type: "text", delta: other });
	assert.deepEqual(watch.provisional().picks, [{ id: "p3", reasons: ["この賞は学習支援を対象にしています"] }]);
	// 段階と中身のどちらも変わらない出力では渡さない
	const n = got.length;
	watch.onPiece({ type: "text", delta: " " });
	assert.equal(got.length, n);
});

test("答え直し (fallback): 何も書く前に考え直しても、同じ行を続けて渡さない", () => {
	const got: string[] = [];
	const watch = watchModel((p) => got.push(p.stage), (s) => rankWriting(s, 8), rankPreview(RANK_INPUT));
	watch.onPiece({ type: "thinking" });
	watch.onPiece({ type: "thinking" });
	watch.onPiece({ type: "text_start" });
	watch.onPiece({ type: "text_start" });
	assert.deepEqual(got, ["thinking", "writing"]);
});

test("中身の作り直しは、要素が閉じたときだけ (書きかけの出力の 1 片ごとには作らない)", () => {
	let builds = 0;
	const preview: Preview<number> = { keep: ["picks/*"], empty: 0, build: (s) => (builds++, s.elements("picks/*").length) };
	const watch = watchModel(() => undefined, (s) => rankWriting(s, 8), preview);
	const text = JSON.stringify(RANK_OUT);
	watch.onPiece({ type: "text_start" });
	for (const ch of text) watch.onPiece({ type: "text", delta: ch });
	assert.equal(builds, RANK_OUT.picks.length);
	assert.equal(watch.provisional(), RANK_OUT.picks.length);
});
