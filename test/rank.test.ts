import { test } from "node:test";
import assert from "node:assert/strict";
import { isRankPreview } from "../src/client/api.ts";
import type { ProgressLine, RankPick, RankPreview } from "../src/shared/api.ts";
import { jstToday } from "../src/shared/catalog.ts";
import { PAY_TEXT, type Answers } from "../src/shared/gate.ts";
import { prepareRank, runRank } from "../worker/api/rank.ts";
import {
	awardsOf,
	bigrams,
	dropRepeatedLacking,
	groupWinners,
	MAX_AWARDS,
	nearPeers,
	nearWinners,
	orgKey,
	peerGroups,
	rankCandidates,
	resultOf,
	terms,
	verifyPeers,
	verifyRank,
	verifySkips,
	winnerCopyCheck,
	winnerTypes,
	type PeerGroup,
	type RankOutput,
	type Winner,
} from "../worker/lib/rank.ts";
import { fakeCaller, program, streamingCaller } from "./fixtures.ts";

/** 写しの照合を外す (写しの照合は専用のテストで見る) */
const NOT_COPIED = (): boolean => false;

const NOW = new Date("2026-12-22T03:00:00Z");
const NPO: Answers = { legal_form: "特定非営利活動法人", pref: "岡山県", founded: null, employees: 0, members: 8, invested: false, can_advance_money: false };

const PROGRAMS = [
	program("p-match"),
	program("p-company-no", { terms: { company: "no" } }),
	program("p-closed", { closes: "2026-12-01" }),
	program("p-undecided", { terms: { max_age_years: 5 } }),
	program("p-yearround", { closes: null, dateBasis: "通年", kind: "賞" }),
];

const w = (wid: string, program_id: string, project: string, extra: Partial<Winner> = {}): Winner => ({
	wid,
	program_id,
	year: 2024,
	round: "2024年度",
	org: `団体${wid}`,
	org_type: "NPO法人",
	pref: "東京都",
	project,
	summary: "",
	source_url: `https://example.org/result/${wid}`,
	...extra,
});

const WINNERS: Winner[] = [
	w("W0001", "p-match", "こども食堂の運営と食材の確保"),
	w("W0002", "p-match", "高齢者の見守りと配食"),
	w("W0003", "p-match", "こども食堂と学習支援", { pref: "岡山県" }),
	w("W0004", "p-match", "こども食堂", { year: null }),
	w("W0005", "p-match", "宇宙開発のロケット"),
	w("W0006", "p-yearround", "学習支援の教材づくり"),
	w("W0007", "p-company-no", "こども食堂"),
];

const polite = (id: string): RankOutput["picks"][number] => ({ id, reasons: [`この制度は${id}の活動を対象にしています。`], lacking: [], cases: [] });

test("候補: 条件に合う・未判定で受付中のもの (通年・未定を含む)。対象外と締切の過ぎたものは除く", () => {
	const got = rankCandidates(PROGRAMS, { ...NPO, legal_form: "合同会社" }, jstToday(NOW)).map((j) => [j.program.id, j.status]);
	assert.deepEqual(got, [
		["p-match", "match"],
		["p-undecided", "undecided"],
		["p-yearround", "match"],
	]);
});

test("言葉の近さ: 2 字の組からひらがなと句読点を含む組を除く", () => {
	assert.deepEqual([...bigrams("こども食堂、学習")], ["食堂", "学習"]);
});

test("近い採択先: 言葉が重なる順。同じ県・同じ種類の団体は少し近い。年が分からない行と、重ならない行は除く", () => {
	const got = nearWinners(groupWinners(WINNERS).get("p-match") ?? [], { text: "倉敷市でこども食堂と学習支援", pref: "岡山県", legalForm: "NPO法人" }, 5).map((x) => x.wid);
	assert.deepEqual(got, ["W0003", "W0001"]);
	assert.deepEqual(nearWinners(WINNERS, { text: "食堂" }, 1).map((x) => x.wid), ["W0001"]);
});

test("事例の結果の書き方: 賞は受賞、最終候補の回は最終候補、ほかは採択", () => {
	assert.equal(resultOf("助成金", "2024年度"), "採択");
	assert.equal(resultOf("賞", "2024年"), "受賞");
	assert.equal(resultOf("賞", "2024年 ファイナリスト"), "最終候補");
});

test("順位の照合: 候補に無い id・重複は捨て、wid はその制度で渡した採択先だけ。事例は 2 件まで", () => {
	const candidates = new Map(PROGRAMS.filter((p) => p.id !== "p-closed").map((p) => [p.id, p]));
	const shown = new Map([
		["p-match", WINNERS.filter((x) => ["W0001", "W0002", "W0003"].includes(x.wid))],
		["p-yearround", WINNERS.filter((x) => x.wid === "W0006")],
	]);
	const out: Pick<RankOutput, "picks"> = {
		picks: [
			{
				id: "p-match",
				reasons: ["この制度はこども食堂の運営費に使えます。", "この制度は先払いのため、費用の立て替えが不要です", "この制度は地域の団体を対象にしています。", "4 つ目は捨てます。"],
				lacking: ["食材の寄付の記録"],
				cases: [
					{ wid: "W0005", what: "渡していない採択先", similarity: "" },
					{ wid: "W0003", what: "地域の子どもの食事と勉強の場", similarity: "同じ県で食堂を運営" },
					{ wid: "W0003", what: "重複", similarity: "" },
					{ wid: "W0001", what: "子ども向けの食事の提供", similarity: "食材の確保" },
					{ wid: "W0002", what: "3 件目は捨てる", similarity: "" },
				],
			},
			{ id: "p-match", reasons: ["重複です。"], lacking: [], cases: [] },
			{ id: "p-closed", reasons: ["締切が過ぎました。"], lacking: [], cases: [] },
			{ id: "no-such", reasons: ["無い制度です。"], lacking: [], cases: [] },
			{ id: "p-yearround", reasons: [" "], lacking: [], cases: [] },
			{ id: "p-undecided", reasons: ["この制度は設立年が分かれば応募できます。"], lacking: [], cases: [{ wid: "W0001", what: "別の制度の採択先", similarity: "" }] },
		],
	};
	const r = verifyRank(out, candidates, shown, NOT_COPIED);
	assert.deepEqual(
		r.picks.map((p) => p.id),
		["p-match", "p-undecided"],
	);
	const first = r.picks[0];
	assert.deepEqual(first?.reasons, ["こども食堂の運営費に使えます", "助成金が先に支払われるため、費用の立て替えが不要です", "地域の団体を対象にしています"], "3 つまで。文末の「。」と文の頭の「この制度は」は外し、「先払い」は何が支払われるかを書く");
	assert.deepEqual(first?.cases, [
		{ org: "団体W0003", orgType: "NPO法人", year: 2024, result: "採択", what: "地域の子どもの食事と勉強の場", similarity: "同じ県で食堂を運営", url: "https://example.org/result/W0003" },
		{ org: "団体W0001", orgType: "NPO法人", year: 2024, result: "採択", what: "子ども向けの食事の提供", similarity: "食材の確保", url: "https://example.org/result/W0001" },
	]);
	assert.deepEqual(r.picks[1]?.cases, []);
	assert.equal(r.dropped.ids, 4);
	assert.equal(r.dropped.cases, 4);
});

test("順位の照合: 理由はです・ます調で、作った日を前提にした言葉の無いものだけ。1 つも残らなければその制度を捨てる", () => {
	const candidates = new Map(PROGRAMS.map((p) => [p.id, p]));
	const r = verifyRank(
		{
			picks: [
				{
					id: "p-match",
					reasons: ["冷蔵庫などの費用を相談したい規模。", "この制度は締切が本日のため、すぐの対応が必要です。", "この制度は子どもの居場所づくりを対象にしています。"],
					lacking: ["応募書類の当日提出準備", "食材の寄付の記録。", "支払時期の見通し"],
					cases: [],
				},
				{ id: "p-yearround", reasons: ["計画がある場合に検討できる", "締切は12月24日と目前です"], lacking: [], cases: [] },
			],
		},
		candidates,
		new Map(),
		NOT_COPIED,
	);
	assert.deepEqual(r.picks, [{ id: "p-match", reasons: ["子どもの居場所づくりを対象にしています"], lacking: ["食材の寄付の記録", "助成金の支払い時期の見通し"], cases: [] }]);
	assert.equal(r.dropped.reasons, 4);
	assert.equal(r.dropped.lacking, 1);
	assert.equal(r.dropped.ids, 1);
});

test("順位の照合: 事例の言い換えが採択先の元の文の写しなら捨てる", () => {
	const long = w("W0101", "p-match", "精神疾患の親をもつ子どもへの長期的つながりを通したオンライン支援の構築");
	const r = verifyRank(
		{
			picks: [
				{
					...polite("p-match"),
					cases: [
						{ wid: "W0101", what: "精神疾患の親をもつ子どもへの長期的つながりを通した支援", similarity: "" },
						{ wid: "W0101", what: "精神疾患の親をもつ子どもをオンラインで支える活動", similarity: "子どもの支援" },
					],
				},
			],
		},
		new Map([["p-match", PROGRAMS[0] ?? program("x")]]),
		new Map([["p-match", [long]]]),
		NOT_COPIED,
	);
	assert.deepEqual(r.picks[0]?.cases.map((c) => c.what), ["精神疾患の親をもつ子どもをオンラインで支える活動"]);
	assert.equal(r.dropped.cases, 1);
});

test("不足している情報: 3 つ以上の制度に出た同じ語は、どの制度にも当てはまる決まり文句とみなして外す (末尾の「の確認」は無視)", () => {
	const picks: RankPick[] = ["a", "b", "c", "d"].map((id, i) => ({
		id,
		reasons: ["x"],
		lacking: [i === 3 ? "対象経費と支払時期" : "対象経費と支払時期の確認", `制度${id}の様式`, ...(i < 2 ? ["食材の寄付の記録"] : [])],
		cases: [],
	}));
	assert.equal(dropRepeatedLacking(picks), 4);
	assert.deepEqual(
		picks.map((p) => p.lacking),
		[["制度aの様式", "食材の寄付の記録"], ["制度bの様式", "食材の寄付の記録"], ["制度cの様式"], ["制度dの様式"]],
	);
});

test("順位の照合: 言い切っていない理由と、することの形でない準備は、書き方に合うものがほかにあるときだけ外す", () => {
	const candidates = new Map(PROGRAMS.map((p) => [p.id, p]));
	const r = verifyRank(
		{
			picks: [
				{
					id: "p-match",
					reasons: ["楽器の修理費に使えます", "移動の費用にも検討できます"],
					lacking: ["稽古の参加者数", "助成金で楽器を買う場合は、保管場所と管理の方法を決める", "渡された情報に無い会場の図面を用意する"],
					cases: [],
				},
				{ id: "p-yearround", reasons: ["稽古の費用に使えると考えられます"], lacking: ["稽古の参加者数"], cases: [] },
			],
		},
		candidates,
		new Map(),
		NOT_COPIED,
	);
	assert.deepEqual(r.picks, [
		{ id: "p-match", reasons: ["楽器の修理費に使えます"], lacking: ["助成金で楽器を買う場合は、保管場所と管理の方法を決める", "選ぶのに使った情報に無い会場の図面を用意する"], cases: [] },
		{ id: "p-yearround", reasons: ["稽古の費用に使えると考えられます"], lacking: ["稽古の参加者数"], cases: [] },
	]);
	assert.deepEqual([r.dropped.reasons, r.dropped.lacking, r.dropped.ids], [1, 1, 0]);
});

test("不足している情報: することの形でも、3 つ以上の制度に出た同じものは決まり文句とみなす (末尾の「を決める」「をまとめる」の違いは無視)", () => {
	const picks: RankPick[] = ["事業計画をまとめる", "事業計画を用意する", "事業計画"].map((x, i) => ({ id: `p${i}`, reasons: ["x"], lacking: [x, `制度${i}の様式を用意する`], cases: [] }));
	assert.equal(dropRepeatedLacking(picks), 3);
	assert.deepEqual(picks.map((p) => p.lacking), [["制度0の様式を用意する"], ["制度1の様式を用意する"], ["制度2の様式を用意する"]]);
});

test("見送りの照合: id は候補にあり勧める制度に無いものだけ。理由はです・ます調で日付の言葉が無いもの。6 件まで", () => {
	const candidates = new Map(PROGRAMS.map((p) => [p.id, p]));
	const r = verifySkips(
		[
			{ id: "p-undecided", reason: "この制度は後払いのため、費用の立て替えが必要です。" },
			{ id: "p-match", reason: "勧める制度に入っています。" },
			{ id: "no-such", reason: "候補に無い制度です。" },
			{ id: "p-undecided", reason: "重複です。" },
			{ id: "p-yearround", reason: "採択例に合同会社がない" },
			{ id: "p-company-no", reason: "この制度は締切まであと3日です。" },
			{ id: "p-company-no", reason: "この制度はシニアの団体が対象で、団体の体制と合うか確認が必要です。" },
		],
		candidates,
		new Set(["p-match"]),
		NOT_COPIED,
	);
	assert.deepEqual(r.skips, [{ id: "p-undecided", reason: "後払いのため、費用の立て替えが必要です" }]);
	assert.equal(r.dropped, 6);
	const many = verifySkips(
		Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, reason: "この制度のテーマは事業と合いません" })),
		new Map(Array.from({ length: 8 }, (_, i) => [`q${i}`, program(`q${i}`)])),
		new Set(),
		NOT_COPIED,
	);
	assert.equal(many.skips.length, 6);
});

test("写しの照合: 理由・不足している情報・類似点・見送りの理由も、モデルに見せた採択先の文と同じ並びがあれば捨てる", () => {
	const project = "精神疾患の親をもつ子どもへの長期的つながりを通したオンライン支援の構築";
	const other = "中山間地域で移動販売車を走らせ買い物に困る高齢者を見守る";
	const own = "公民館で月2回のこども食堂と中学生の学習支援を開いています";
	const shown = new Map([["p-match", [w("W0201", "p-match", project), w("W0202", "p-match", own)]]]);
	const pool = new Map(peerGroups(PROGRAMS, new Map([["p-yearround", [w("W0203", "p-yearround", other)]]])).map((g) => [g.gid, g]));
	assert.equal(pool.size, 1, "類似する団体の候補の文も相手にする");
	const copied = winnerCopyCheck(shown, pool, PROGRAMS, [own]);
	const candidates = new Map(PROGRAMS.map((p) => [p.id, p]));
	const r = verifyRank(
		{
			picks: [
				{
					id: "p-match",
					reasons: [`この制度には${project}の採択例があります`, "この制度は公民館で月2回のこども食堂と中学生の学習支援を開く団体に合います"],
					lacking: ["子どもへの長期的つながりを通したオンライン支援", "食材の寄付の記録"],
					cases: [
						{ wid: "W0201", what: "親の病気で悩む子を支える活動", similarity: "移動販売車を走らせ買い物に困る高齢者を見守る点" },
						{ wid: "W0201", what: "親の病気で悩む子を支える活動", similarity: "子どもの支援" },
					],
				},
				{ id: "p-yearround", reasons: [`この賞は${other}団体を選んでいます`], lacking: [], cases: [] },
			],
		},
		candidates,
		shown,
		copied,
	);
	assert.deepEqual(r.picks.map((p) => p.id), ["p-match"], "理由が 1 つも残らない制度は外す");
	assert.deepEqual(r.picks[0]?.reasons, ["公民館で月2回のこども食堂と中学生の学習支援を開く団体に合います"], "団体の入力にもある並びは写しとみなさない");
	assert.deepEqual(r.picks[0]?.lacking, ["食材の寄付の記録"]);
	assert.deepEqual(r.picks[0]?.cases.map((c) => c.similarity), ["子どもの支援"]);
	assert.deepEqual([r.dropped.reasons, r.dropped.lacking, r.dropped.cases], [2, 1, 1]);
	const s = verifySkips([{ id: "p-undecided", reason: `この制度は${other}事業が中心です` }], candidates, new Set(), copied);
	assert.deepEqual(s, { skips: [], dropped: 1 });
});

// ---------- 類似する団体 ----------

const PEER_PROGRAMS = [program("g-a", { name: "制度A" }), program("g-b", { name: "制度B", kind: "賞" }), program("g-c", { name: "制度C" })];
const PEER_ROWS: Winner[] = [
	w("W2001", "g-a", "こども食堂と学習支援の居場所", { org: "特定非営利活動法人ひだまり", org_type: "NPO法人", pref: "岡山県", year: 2025, amount_yen: 500000 }),
	w("W2002", "g-b", "子どもの居場所と食事", { org: "NPO法人 ひだまり", org_type: "", pref: "岡山県", year: 2024, round: "ファイナリスト" }),
	w("W2003", "g-c", "子ども食堂の運営", { org: "株式会社ひだまり", org_type: "株式会社", pref: "岡山県", year: 2025 }),
	w("W2004", "g-a", "こども食堂", { org: "ひだまり", org_type: "", pref: "", year: 2023 }),
	w("W2005", "g-a", "子ども食堂の送迎", { org: "(個人)", org_type: "個人", pref: "岡山県", year: 2025 }),
	w("W2006", "g-a", "こども食堂の食材", { org: "あおぞら食堂", org_type: "任意団体など", pref: "広島県", year: null }),
	w("W2007", "soil-x", "こども食堂", { org: "特定非営利活動法人ひだまり", pref: "岡山県", year: 2025 }),
	w("W2008", "g-a", "宇宙のロケット開発", { org: "株式会社そら", org_type: "株式会社", pref: "東京都", year: 2025 }),
	w("W2009", "g-a", "こども食堂と学習支援の居場所 (2 回目の事業)", { org: "特定非営利活動法人ひだまり", org_type: "NPO法人", pref: "岡山県", year: 2025, amount_yen: 300000, source_url: "https://example.org/result/W2009" }),
];

test("同じ団体とみなす鍵: 法人格の書き方 (前後・NPO法人) と空白はそろえ、種類か県が違えば別の団体。個人は null", () => {
	const key = (wid: string): string | null => orgKey(PEER_ROWS.find((x) => x.wid === wid) ?? w("x", "x", ""));
	assert.equal(key("W2001"), key("W2002"));
	assert.notEqual(key("W2001"), key("W2003"), "株式会社と NPO法人の同名は別の団体");
	assert.notEqual(key("W2001"), key("W2004"), "種類と県の分からない同名は別の団体");
	assert.equal(key("W2005"), null);
	assert.equal(orgKey(w("x", "x", "", { org: "スタンドバイ株式会社", org_type: "" })), orgKey(w("y", "x", "", { org: "株式会社スタンドバイ", org_type: "株式会社" })));
});

test("類似する団体のまとまり: programs.json にある制度の、年の分かる行だけ。採択は年の新しい順、同じ制度・同じ年は 1 つ (額は行が 1 つのときだけ)", () => {
	const groups = peerGroups(PEER_PROGRAMS, groupWinners(PEER_ROWS));
	const byGid = new Map(groups.map((g) => [g.gid, g]));
	assert.deepEqual([...byGid.keys()].sort(), ["W2001", "W2003", "W2004", "W2008"]);
	const hidamari = byGid.get("W2001");
	assert.equal(hidamari?.org, "特定非営利活動法人ひだまり");
	assert.equal(hidamari?.orgType, "NPO法人");
	assert.deepEqual(
		hidamari?.rows.map((r) => r.wid),
		["W2001", "W2009", "W2002"],
		"programs.json に無い制度 (soil-x) の行は入れない",
	);
	const programs = new Map(PEER_PROGRAMS.map((p) => [p.id, p]));
	assert.deepEqual(hidamari ? awardsOf(hidamari, programs) : [], [
		{ programId: "g-a", year: 2025, result: "採択", amountYen: null, url: "https://example.org/result/W2001" },
		{ programId: "g-b", year: 2024, result: "最終候補", amountYen: null, url: "https://example.org/result/W2002" },
	]);
	const many: PeerGroup = { gid: "W30", org: "団体", orgType: null, pref: "", rows: Array.from({ length: 9 }, (_, i) => w(`W3${i}`, "g-a", "x", { year: 2020 - i })) };
	assert.equal(awardsOf(many, programs).length, MAX_AWARDS);
});

test("事業の近い団体: 重なった言葉の珍しさの和を、団体の文の言葉の量で割った順。重ならない団体は除く", () => {
	const groups = peerGroups(PEER_PROGRAMS, groupWinners(PEER_ROWS));
	const got = nearPeers(groups, { text: "倉敷市でこども食堂と中学生の学習支援", pref: "岡山県", legalForm: "特定非営利活動法人" }, 3).map((g) => g.gid);
	assert.deepEqual(got, ["W2001", "W2004", "W2003"], "「こども食堂」だけの W2004 は、ほかの語の多い W2003 より近い");
	assert.ok(!nearPeers(groups, { text: "こども食堂" }, 10).some((g) => g.gid === "W2008"));
});

test("事業の近い団体: 同じ文なら同じ県・同じ種類の団体を先に。カタカナの語は 1 語として数える。同じ制度の団体は 3 つまで", () => {
	const same = (wid: string, extra: Partial<Winner>): Winner => w(wid, "g-a", "こども食堂", { org: `団体${wid}`, org_type: "", pref: "", ...extra });
	const groups = peerGroups(PEER_PROGRAMS, groupWinners([same("W1", {}), same("W2", { pref: "岡山県" }), same("W3", { org_type: "NPO法人" }), same("W4", { org_type: "NPO法人", pref: "岡山県" }), same("W5", { program_id: "g-b" })]));
	const got = nearPeers(groups, { text: "こども食堂", pref: "岡山県", legalForm: "特定非営利活動法人" }, 5).map((g) => g.gid);
	assert.deepEqual(got, ["W4", "W2", "W3", "W5"], "g-a の団体は 3 つまで (W1 は入らない)");
	assert.deepEqual([...terms("ボランティアのこども食堂")], ["ボランティア", "食堂"]);
});

test("類似する団体の照合: gid は渡した団体だけ。説明が元の文の写し・日付の言葉なら捨てる。採択された制度と URL はデータから付ける", () => {
	const groups = peerGroups(PEER_PROGRAMS, groupWinners(PEER_ROWS));
	const pool = new Map(groups.filter((g) => g.gid !== "W2008").map((g) => [g.gid, g]));
	const programs = new Map(PEER_PROGRAMS.map((p) => [p.id, p]));
	const r = verifyPeers(
		[
			{ gid: "W2008", what: "渡していない団体" },
			{ gid: "W2001", what: "子どもの食事と勉強の居場所。" },
			{ gid: "W2001", what: "重複" },
			{ gid: "W2003", what: "子ども食堂の運営" },
			{ gid: "W2004", what: "今月から始めた子どもの食事の場" },
			{ gid: " W2004 ", what: "子ども向けの食事の提供" },
		],
		pool,
		programs,
	);
	assert.deepEqual(
		r.peers.map((p) => [p.org, p.what, p.awards.map((a) => a.programId)]),
		[
			["特定非営利活動法人ひだまり", "子どもの食事と勉強の居場所", ["g-a", "g-b"]],
			["ひだまり", "子ども向けの食事の提供", ["g-a"]],
		],
	);
	assert.equal(r.dropped, 4);
	const passed = new Set([...pool.values()].flatMap((g) => g.rows.map((x) => x.source_url)));
	assert.ok(r.peers.every((p) => p.awards.every((a) => a.url !== null && passed.has(a.url))), "URL は渡した行の公式ページだけ");
	const six = new Map(Array.from({ length: 6 }, (_, i): [string, PeerGroup] => [`G${i}`, { gid: `G${i}`, org: `団体${i}`, orgType: null, pref: "", rows: [w(`G${i}`, "g-a", "x")] }]));
	const many = verifyPeers([...six.keys()].map((gid) => ({ gid, what: "子どもの居場所" })), six, programs);
	assert.equal(many.peers.length, 4, "4 団体まで");
});

test("採択先の団体の種類ごとの数: 多い順。採択先のデータが無い制度は null", () => {
	assert.deepEqual(winnerTypes([w("a", "p", ""), w("b", "p", "", { org_type: "株式会社" }), w("c", "p", ""), w("d", "p", "", { org_type: "" })]), { NPO法人: 2, 不明: 1, 株式会社: 1 });
	assert.equal(winnerTypes([]), null);
});

// ---------- 流れ ----------

test("順位の流れ: サーバーで判定し直した候補と、近い採択先・類似する団体の候補だけをモデルに渡す。採択先の一覧そのものは返さない", async () => {
	const prep = prepareRank({ request: { answers: { ...NPO, legal_form: "合同会社" }, activities: "倉敷市でこども食堂と学習支援", need: "食材と教材" }, programs: PROGRAMS, winners: groupWinners(WINNERS), now: NOW });
	assert.deepEqual(
		prep.candidates.map((j) => j.program.id),
		["p-match", "p-undecided", "p-yearround"],
	);
	assert.deepEqual([...prep.shown.keys()], ["p-match", "p-yearround"]);
	assert.ok(prep.user.includes('"wid":"W0003"') && prep.user.includes('"wid":"W0006"'));
	assert.ok(!prep.user.includes('"wid":"W0007"'), "対象外の制度の採択先は事例に渡さない");
	assert.ok(!prep.user.includes("W0005"), "言葉が重ならない採択先は渡さない");
	assert.ok(prep.user.includes('"gid":"W0007"'), "類似する団体は、この団体が対象外の制度の採択先からも選ぶ");
	assert.ok(!prep.user.includes("2026-12-22"), "今日の日付は渡さない (今日を基準にした言葉を書かせないため)");
	assert.ok(prep.user.includes('"winnerTypes":{"NPO法人":'));
	assert.ok(prep.user.includes(`"pay":"${PAY_TEXT.prepaid}"`), "支払いの時期は、下書きに渡すもの・制度の詳細の画面と同じ文");
	const fake = fakeCaller([
		{
			picks: [{ id: "p-yearround", reasons: ["この賞は学習支援の教材に使えます"], lacking: [], cases: [{ wid: "W0006", what: "教材の制作", similarity: "学習支援" }] }],
			skips: [{ id: "p-match", reason: "この制度のテーマは団体の事業と合いません" }],
			peers: [{ gid: "W0007", what: "地域の子どもに食事を出す団体" }],
		},
	]);
	const r = await runRank(prep, fake.caller, "sonnet");
	assert.equal(fake.seen[0]?.family, "sonnet");
	assert.equal(fake.seen[0]?.effort, "medium");
	assert.deepEqual(r.body, {
		picks: [{ id: "p-yearround", reasons: ["この賞は学習支援の教材に使えます"], lacking: [], cases: [{ org: "団体W0006", orgType: "NPO法人", year: 2024, result: "受賞", what: "教材の制作", similarity: "学習支援", url: "https://example.org/result/W0006" }] }],
		skips: [{ id: "p-match", reason: "この制度のテーマは団体の事業と合いません" }],
		peers: [{ org: "団体W0007", orgType: "NPO法人", what: "地域の子どもに食事を出す団体", awards: [{ programId: "p-company-no", year: 2024, result: "採択", amountYen: null, url: "https://example.org/result/W0007" }] }],
		candidates: 3,
		model: "claude-test-9",
		fallback: false,
	});
	assert.equal(r.costUsd, 0.01);
});

test("順位の流れ: 候補が 0 件ならモデルを呼ばない", async () => {
	const prep = prepareRank({ request: { answers: NPO, activities: "x", need: "" }, programs: [program("p-closed", { closes: "2026-01-01" })], winners: new Map(), now: NOW });
	const fake = fakeCaller([]);
	const r = await runRank(prep, fake.caller, "sonnet");
	assert.equal(fake.seen.length, 0);
	assert.deepEqual(r.body, { picks: [], skips: [], peers: [], candidates: 0, model: "", fallback: false });
	assert.equal(r.costUsd, 0);
});

test("順位の進み具合: 候補を絞った数 → 考える → 書き終えた候補の数 (多くて選ぶ数) と見送り・類似する団体 → 照合", async () => {
	const prep = prepareRank({ request: { answers: NPO, activities: "倉敷市でこども食堂と学習支援", need: "食材と教材" }, programs: PROGRAMS, winners: groupWinners(WINNERS), now: NOW });
	const pick = (id: string) => ({ id, reasons: ["理由 } と \" を含みます"], lacking: [], cases: [] });
	const fake = streamingCaller([{ picks: [pick("p-match"), pick("p-undecided"), pick("p-yearround")], skips: [], peers: [] }], { size: 5 });
	const seen: ProgressLine[] = [];
	await runRank(prep, fake.caller, "sonnet", { progress: (p) => seen.push(p), signal: new AbortController().signal });
	assert.equal(prep.candidates.length, 4);
	const { content: _, ...first } = seen[0] ?? { stage: "thinking" };
	assert.deepEqual(first, { stage: "candidates", done: 4, total: PROGRAMS.length });
	assert.deepEqual(
		seen.slice(1).map((p) => (p.stage === "writing" ? `${p.done}/${p.total}` : p.stage)),
		["thinking", "0/6", "1/6", "2/6", "3/6", "4/6", "5/6", "verify"],
	);
	assert.ok(fake.seen[0]?.signal, "中止の合図をモデルに渡す");
	// どの行にも絞り込みの内訳が付き、勧める制度は書き終えた分だけ (照合の段階には最後の分)
	const contents = seen.map((p): RankPreview => {
		assert.ok(isRankPreview(p.content), "中身の形");
		return p.content;
	});
	assert.ok(contents.every((c) => c.filter === prep.filter));
	assert.deepEqual(prep.filter, { programs: 5, candidates: 4, undecided: 1, excluded: { count: 0, reasons: [] }, advance: 0, closed: 1 });
	assert.deepEqual(contents.map((c) => c.provisional.picks.length), [0, 0, 0, 1, 2, 3, 3, 3, 3]);
	assert.deepEqual(contents.at(-1)?.provisional.picks.map((p) => p.id), ["p-match", "p-undecided", "p-yearround"]);
});
