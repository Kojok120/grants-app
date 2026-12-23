// 制度の提案: 候補の選び方、近い採択先・類似する団体の選び方、モデルの答えの照合 (純粋関数)
import { z } from "zod";
import { ANSWER_LABELS } from "../../src/shared/answers.ts";
import type { RankCase, RankPeer, RankPeerAward, RankPick, RankSkip } from "../../src/shared/api.ts";
import { formatPartDay, isCandidate, judgeAll, type Judged, type Today } from "../../src/shared/catalog.ts";
import { PAY_TEXT, type Answers } from "../../src/shared/gate.ts";
import type { Program } from "../../src/shared/programs.ts";
import { norm } from "./text.ts";
import {
	clarifyPayment,
	copiesSource,
	copyCheck,
	dropFinalPeriod,
	dropLeadingProgram,
	endsWithCheck,
	isHedged,
	isPolite,
	isTask,
	preferred,
	relativeDateWords,
	rewordGiven,
	spellPrepaid,
	type CopyCheck,
} from "./wording.ts";

/** 採択先の 1 行 (R2 の winners_internal.json。非公開) */
export const WinnerSchema = z.object({
	wid: z.string(),
	program_id: z.string(),
	year: z.number().int().nullable(),
	round: z.string(),
	org: z.string(),
	org_type: z.string(),
	pref: z.string(),
	project: z.string(),
	summary: z.string(),
	/** 採択の額 (円)。分からなければ null */
	amount_yen: z.number().nullable().optional(),
	source_url: z.string(),
});
export type Winner = z.infer<typeof WinnerSchema>;
export const WinnersFileSchema = z.array(WinnerSchema);

/** 候補: 条件に合う・未判定で、締切が過ぎていないもの (通年・未定を含む)。対象外、費用の立て替えが難しい後払いの制度、受付が終わったものは除く */
export function rankCandidates(programs: readonly Program[], answers: Answers, today: Today): Judged[] {
	return judgeAll(programs, answers, today).filter(isCandidate);
}

/** 2 字ずつの組 (ひらがな・空白・句読点を含む組は除く)。言葉の近さを測るのに使う */
export function bigrams(text: string): Set<string> {
	const t = text.normalize("NFKC").toLowerCase();
	const out = new Set<string>();
	for (let i = 0; i + 1 < t.length; i++) {
		const g = t.slice(i, i + 2);
		if (!/[ぁ-ん\s、。・，．,.()（）「」『』:：;；!?！？\-ー]/.test(g)) out.add(g);
	}
	return out;
}

const PREF_BONUS = 5;
const TYPE_BONUS = 3;

/** 団体の種類の書き方をそろえる (NPO法人・特定非営利活動法人 など) */
function typeKey(s: string): string {
	const t = s.normalize("NFKC");
	if (/NPO|特定非営利/.test(t)) return "npo";
	if (/一般社団|公益社団/.test(t)) return "sha";
	if (/一般財団|公益財団/.test(t)) return "zai";
	return t.trim();
}

/**
 * 制度の採択先のうち、団体の活動と言葉が近いものを n 件 (近い順)。年が分からない行・言葉が 1 つも重ならない行は除く。
 * 同じ県・同じ種類の団体は少し近いとみなす。採択先が数千件の制度でも、モデルに渡すのはこの n 件だけ
 */
export function nearWinners(ws: readonly Winner[], profile: { text: string; pref?: string | null; legalForm?: string | null }, n: number): Winner[] {
	const mine = bigrams(profile.text);
	const pref = (profile.pref ?? "").replace(/[都府県]$/, "");
	const type = profile.legalForm ? typeKey(profile.legalForm) : "";
	const scored: { w: Winner; s: number }[] = [];
	for (const w of ws) {
		if (w.year === null) continue;
		let overlap = 0;
		for (const g of bigrams(`${w.project} ${w.summary}`)) if (mine.has(g)) overlap++;
		if (overlap === 0) continue;
		const s = overlap + (pref !== "" && w.pref.includes(pref) ? PREF_BONUS : 0) + (type !== "" && typeKey(w.org_type) === type ? TYPE_BONUS : 0);
		scored.push({ w, s });
	}
	return scored
		.sort((a, b) => b.s - a.s || (b.w.year ?? 0) - (a.w.year ?? 0) || a.w.wid.localeCompare(b.w.wid))
		.slice(0, n)
		.map((x) => x.w);
}

/** 制度ごとの採択先 (制度の id → 行) */
export function groupWinners(ws: readonly Winner[]): Map<string, Winner[]> {
	const by = new Map<string, Winner[]>();
	for (const w of ws) {
		const list = by.get(w.program_id);
		if (list) list.push(w);
		else by.set(w.program_id, [w]);
	}
	return by;
}

// ---------- 類似する団体 (画面の「類似する団体が採択された制度」) ----------

const LEGAL_TOKEN = /特定非営利活動法人|認定NPO法人|NPO法人|一般社団法人|公益社団法人|一般財団法人|公益財団法人|社会福祉法人|学校法人|医療法人|株式会社|合同会社|有限会社|合名会社|合資会社|\(株\)|\(同\)|\(一社\)|\(一財\)|\(特非\)/;

/** 団体の種類の表示 (不明・空は null) */
const orgTypeOf = (s: string): string | null => {
	const t = s.trim();
	return t === "" || t === "不明" ? null : t;
};

/** 個人の採択 (名前を出さない) */
const isPerson = (w: Winner): boolean => w.org_type.trim() === "個人" || /^[(（]個人[)）]$/.test(w.org.trim());

/**
 * 同じ団体とみなす鍵: 法人の種類 + 法人格を除いた名前 + 都道府県。
 * 種類か県が違う (片方だけ分からないときを含む) 行は別の団体とみなす。同じ名前の別の団体 (いのちの電話・株式会社と NPO法人の同名) をまとめて、
 * 採っていない制度を採ったと見せないため。法人格は名前の前後どちらにあってもよい。名前の無い行と個人は null
 */
export function orgKey(w: Winner): string | null {
	if (isPerson(w)) return null;
	const name = w.org.normalize("NFKC").replace(/\s+/g, "");
	const token = LEGAL_TOKEN.exec(name)?.[0] ?? "";
	const core = name.replace(new RegExp(LEGAL_TOKEN.source, "g"), "");
	if (core === "") return null;
	const type = token !== "" ? typeKey(token) : orgTypeOf(w.org_type) ? typeKey(w.org_type) : "";
	return `${type}|${core}|${w.pref.trim()}`;
}

/** 採択された団体のまとまり (同じ団体とみなした行) */
export interface PeerGroup {
	/** まとまりの id (行の wid のうち最小のもの)。モデルにはこれで選ばせる */
	gid: string;
	/** 表示する団体名 (一番新しい行の名前) */
	org: string;
	orgType: string | null;
	pref: string;
	/** 年の新しい順 */
	rows: Winner[];
}

/**
 * 採択先を団体ごとにまとめる。programs.json にある制度の行だけ (画面が制度名と応募できるかを出せるように)。
 * 年が分からない行と個人は除く (年つきで出すため・名前を出さないため)
 */
export function peerGroups(programs: readonly Program[], winners: ReadonlyMap<string, readonly Winner[]>): PeerGroup[] {
	const by = new Map<string, Winner[]>();
	for (const p of programs) {
		for (const w of winners.get(p.id) ?? []) {
			if (w.year === null) continue;
			const key = orgKey(w);
			if (key === null) continue;
			const list = by.get(key);
			if (list) list.push(w);
			else by.set(key, [w]);
		}
	}
	return [...by.values()].flatMap((rows) => {
		const sorted = [...rows].sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.wid.localeCompare(b.wid));
		const first = sorted[0];
		if (!first) return [];
		return [
			{
				gid: rows.reduce((min, r) => (r.wid < min ? r.wid : min), first.wid),
				org: first.org.trim(),
				orgType: sorted.map((r) => orgTypeOf(r.org_type)).find((t) => t !== null) ?? null,
				pref: first.pref.trim(),
				rows: sorted,
			},
		];
	});
}

/** 団体の事業の文 (事業名と概要。同じ文は 1 回) */
const peerTexts = (g: PeerGroup): string[] => [...new Set(g.rows.flatMap((r) => [r.project.trim(), r.summary.trim()]).filter((s) => s !== ""))];

/** 類似する団体の候補のうち、一番新しい採択が同じ制度の団体の数の上限 (採択先の多い制度の団体ばかりにならないように) */
export const PEERS_PER_PROGRAM = 3;
/** 同じ県・同じ種類の団体に足す近さ (言葉の近さは 0〜1 ほど) */
const PEER_PREF_BONUS = 0.3;
const PEER_TYPE_BONUS = 0.15;

/**
 * 事業の言葉: 漢字などは 2 字ずつの組、カタカナの語 (2 字以上) は語のまま (長いカタカナの語が組をたくさん作って重くならないように)。
 * ひらがな・空白・句読点は区切り
 */
export function terms(text: string): Set<string> {
	const t = text.normalize("NFKC").toLowerCase();
	const out = new Set<string>();
	for (const m of t.matchAll(/[ァ-ヴ][ァ-ヴー]+/g)) out.add(m[0]);
	for (const g of bigrams(t.replace(/[ァ-ヴー]+/g, " "))) out.add(g);
	return out;
}

/**
 * 事業の言葉が近い団体を n 件 (近い順)。言葉が 1 つも重ならない団体は除く。
 * 近さは重なった言葉の珍しさ (多くの団体に出る語ほど軽い) の和を、団体の文の言葉の量で割ったもの。同じ県・同じ種類の団体は少し近いとみなす。
 * 一番新しい採択が同じ制度の団体は PEERS_PER_PROGRAM まで (いろいろな制度を挙げられるように)
 */
export function nearPeers(groups: readonly PeerGroup[], profile: { text: string; pref?: string | null; legalForm?: string | null }, n: number): PeerGroup[] {
	const mine = terms(profile.text);
	const pref = (profile.pref ?? "").replace(/[都府県]$/, "");
	const type = profile.legalForm ? typeKey(profile.legalForm) : "";
	const sets = groups.map((g) => terms(peerTexts(g).join(" ")));
	const df = new Map<string, number>();
	for (const set of sets) for (const x of set) df.set(x, (df.get(x) ?? 0) + 1);
	const idf = (x: string): number => Math.log(1 + groups.length / (df.get(x) ?? 1));
	const scored: { g: PeerGroup; s: number }[] = [];
	groups.forEach((g, i) => {
		const theirs = sets[i] ?? new Set<string>();
		let overlap = 0;
		let size = 0;
		for (const x of theirs) {
			const v = idf(x);
			size += v * v;
			if (mine.has(x)) overlap += v;
		}
		if (overlap === 0) return;
		const s = overlap / Math.sqrt(size) + (pref !== "" && g.pref.includes(pref) ? PEER_PREF_BONUS : 0) + (type !== "" && g.orgType !== null && typeKey(g.orgType) === type ? PEER_TYPE_BONUS : 0);
		scored.push({ g, s });
	});
	const out: PeerGroup[] = [];
	const perProgram = new Map<string, number>();
	for (const { g } of scored.sort((a, b) => b.s - a.s || (b.g.rows[0]?.year ?? 0) - (a.g.rows[0]?.year ?? 0) || a.g.gid.localeCompare(b.g.gid))) {
		if (out.length >= n) break;
		const main = g.rows[0]?.program_id ?? "";
		const k = perProgram.get(main) ?? 0;
		if (k >= PEERS_PER_PROGRAM) continue;
		perProgram.set(main, k + 1);
		out.push(g);
	}
	return out;
}

/** 1 つの団体で返す採択の数 */
export const MAX_AWARDS = 6;

/**
 * 団体が採択された制度 (年の新しい順。同じ制度・同じ年は 1 つ)。額は同じ制度・同じ年の行が 1 つのときだけ付ける。
 * URL はデータの公式ページ (モデルは URL を書かない)
 */
export function awardsOf(g: PeerGroup, programs: ReadonlyMap<string, Program>): RankPeerAward[] {
	const out: RankPeerAward[] = [];
	const seen = new Map<string, number>();
	for (const w of g.rows) {
		const p = programs.get(w.program_id);
		if (!p || w.year === null) continue;
		const k = `${w.program_id}|${w.year}`;
		const at = seen.get(k);
		if (at !== undefined) {
			const prev = out[at];
			if (prev) prev.amountYen = null;
			continue;
		}
		if (out.length >= MAX_AWARDS) continue;
		seen.set(k, out.length);
		out.push({ programId: p.id, year: w.year, result: resultOf(p.kind, w.round), amountYen: w.amount_yen ?? null, url: w.source_url.startsWith("http") ? w.source_url : null });
	}
	return out;
}

/** モデルに渡す団体の 1 行 */
export function peerLine(g: PeerGroup, programs: ReadonlyMap<string, Program>): Record<string, unknown> {
	return {
		gid: g.gid,
		org: g.org,
		type: g.orgType ?? "不明",
		pref: g.pref,
		projects: peerTexts(g).slice(0, 3).map((s) => cut(s, 120)),
		awards: awardsOf(g, programs).map((a) => ({ program: programs.get(a.programId)?.name ?? a.programId, year: a.year })),
	};
}

// ---------- モデルの出力の形 ----------

// null を使わない。picks の要素の最後は短い項目にする (cases の wid)
export const RankOutputSchema = z.object({
	picks: z.array(
		z.object({
			id: z.string(),
			reasons: z.array(z.string()),
			lacking: z.array(z.string()),
			cases: z.array(z.object({ what: z.string(), similarity: z.string(), wid: z.string() })),
		}),
	),
	skips: z.array(z.object({ id: z.string(), reason: z.string() })),
	peers: z.array(z.object({ gid: z.string(), what: z.string() })),
});
export type RankOutput = z.infer<typeof RankOutputSchema>;

export const MAX_PICKS = 8;
const MAX_CASES = 2;
export const MAX_SKIPS = 6;
export const MAX_PEERS = 4;
/** 「応募までに準備すること」(lacking) の 1 つの長さ。モデルに頼む上限と、それを超えた答えを切る長さ */
export const LACKING_CHARS = 35;
const LACKING_CUT = 60;
/** 同じ「不足している情報」がこの数より多くの制度に出たら、どの制度にも当てはまる決まり文句とみなして外す */
export const MAX_SAME_LACKING = 2;

/** 採択 / 受賞 / 最終候補 (賞は受賞。回の名前に最終候補・ファイナリストとあれば最終候補) */
export function resultOf(kind: Program["kind"], round: string): string {
	if (/最終候補|ファイナリスト|finalist/i.test(round)) return "最終候補";
	return kind === "賞" ? "受賞" : "採択";
}

const cut = (s: string, n: number): string => {
	const t = s.trim();
	return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 理由の文として使えるか: です・ます調で、作った日を前提にした言葉が無い */
const sentenceOk = (s: string): boolean => s !== "" && isPolite(s) && relativeDateWords(s).length === 0;

/** 文を捨てずに直せるところを直す: 文末の「。」、何の支払いか、「渡された情報」 */
const tidy = (s: string, max: number, kind: string): string => rewordGiven(clarifyPayment(dropFinalPeriod(cut(s, max)), kind), "選ぶのに使った");
/** 理由の文: tidy に加えて、文の頭の「この制度は」を外し、「先払い」を何が先に支払われるかの分かる言い方にする */
const tidyReason = (s: string, max: number, kind: string): string => spellPrepaid(dropLeadingProgram(tidy(s, max, kind)), kind);

/** 照合で落とした数 (記録用) */
export interface RankDropped {
	/** 候補に無い・重複・理由が残らなかった制度 */
	ids: number;
	/** 渡していない採択先・元の文の写し・日付の言葉の事例 */
	cases: number;
	/** です・ます調でない・日付の言葉を含む・言い切っていない理由 */
	reasons: number;
	/** 日付の言葉を含む・することの形でない・決まり文句の不足している情報 */
	lacking: number;
	skips: number;
	peers: number;
}

/**
 * どの制度にも当てはまる決まり文句 (同じ語が MAX_SAME_LACKING より多くの制度に出たもの) を外す。
 * 比べるときは空白・全角半角と、末尾の「の確認」「を決める」「をまとめる」などを無視する。外した数を返す
 */
export function dropRepeatedLacking(picks: RankPick[]): number {
	const key = (s: string): string => norm(s).replace(/(?:の確認|(?:の確認)?を(?:する|行う|確認する|確かめる|決める|まとめる|整理する|用意する|準備する|作る|作成する))$/, "");
	const count = new Map<string, number>();
	for (const p of picks) for (const k of new Set(p.lacking.map(key))) count.set(k, (count.get(k) ?? 0) + 1);
	let dropped = 0;
	for (const p of picks) {
		const kept = p.lacking.filter((x) => (count.get(key(x)) ?? 0) <= MAX_SAME_LACKING);
		dropped += p.lacking.length - kept.length;
		p.lacking = kept;
	}
	return dropped;
}

/**
 * 勧める制度の照合。候補に無い id・重複は捨て、事例の wid はその制度についてモデルに渡した採択先にあるものだけ残す。
 * 理由はです・ます調で作った日を前提にした言葉の無いものだけ (1 つも残らなければその制度を捨てる)。文末の「。」は外す。
 * 言い切っていない理由 (「検討できます」で終わるなど) は、言い切った理由がほかにあるときだけ外す。文の頭の「この制度は」と「先払い」は直す。
 * 不足している情報は日付の言葉と決まり文句を外し、することの形 (〜を決める) のものがあれば、それだけを残す。何の支払いかの無い「支払時期」は「助成金の支払い時期」のように直す。事例の言い換えが元の文の写しなら捨てる。
 * 理由・不足している情報・類似点も、モデルに見せた採択先の文と同じ並びを含むもの (copied) は捨てる。
 * 採択先の一覧そのものは返さず、選ばれた事例の団体名・種類・年・言い換え・出典だけを返す
 */
export function verifyRank(
	out: Pick<RankOutput, "picks">,
	candidates: ReadonlyMap<string, Program>,
	shown: ReadonlyMap<string, readonly Winner[]>,
	copied: CopyCheck,
): { picks: RankPick[]; dropped: Pick<RankDropped, "ids" | "cases" | "reasons" | "lacking"> } {
	const picks: RankPick[] = [];
	const dropped = { ids: 0, cases: 0, reasons: 0, lacking: 0 };
	for (const p of out.picks) {
		const program = candidates.get(p.id);
		if (!program || picks.some((x) => x.id === p.id) || picks.length >= MAX_PICKS) {
			dropped.ids++;
			continue;
		}
		const written = p.reasons.map((r) => tidyReason(r, 160, program.kind)).filter((r) => r !== "");
		const good = preferred(
			written.filter((r) => sentenceOk(r) && !copied(r)),
			(r) => !isHedged(r),
		);
		const reasons = good.slice(0, 3);
		dropped.reasons += written.length - good.length;
		if (reasons.length === 0) {
			dropped.ids++;
			continue;
		}
		const pool = new Map((shown.get(p.id) ?? []).map((w) => [w.wid, w]));
		const cases: RankCase[] = [];
		const used = new Set<string>();
		for (const c of p.cases) {
			const w = pool.get(c.wid.trim());
			const what = cut(c.what, 80);
			const similarity = cut(c.similarity, 80);
			if (!w || w.year === null || used.has(w.wid) || what === "" || cases.length >= MAX_CASES || copiesSource(what, [w.project, w.summary]) || copied(what) || copied(similarity) || relativeDateWords(`${what} ${similarity}`).length > 0) {
				dropped.cases++;
				continue;
			}
			used.add(w.wid);
			cases.push({ org: w.org, orgType: orgTypeOf(w.org_type), year: w.year, result: resultOf(program.kind, w.round), what, similarity, url: w.source_url.startsWith("http") ? w.source_url : null });
		}
		const lackingAll = p.lacking.map((x) => tidy(x, LACKING_CUT, program.kind)).filter((x) => x !== "");
		const lacking = preferred(
			lackingAll.filter((x) => relativeDateWords(x).length === 0 && !copied(x)),
			isTask,
		).slice(0, 3);
		dropped.lacking += lackingAll.length - lacking.length;
		picks.push({ id: p.id, reasons, lacking, cases });
	}
	dropped.lacking += dropRepeatedLacking(picks);
	return { picks, dropped };
}

/** モデルに見せた採択先の文 (制度ごとの採択先と、類似する団体の候補) の写しを調べる関数。own は団体の入力 */
export function winnerCopyCheck(shown: ReadonlyMap<string, readonly Winner[]>, peerPool: ReadonlyMap<string, PeerGroup>, candidates: Iterable<Program>, own: readonly string[]): CopyCheck {
	const rows = [...[...shown.values()].flat(), ...[...peerPool.values()].flatMap((g) => g.rows)];
	return copyCheck(
		rows.flatMap((r) => [r.project, r.summary]),
		[...own, ...[...candidates].map((p) => JSON.stringify(p))],
	);
}

/**
 * 見送りをすすめる制度の照合。id は候補にあり、勧める制度に入っていないものだけ。重複は捨てる。
 * 理由はです・ます調で、作った日を前提にした言葉と採択先の文の写しの無いものだけ (文末の「。」と文の頭の「この制度は」は外す)。
 * 「確認が必要です」で終わるものは、見送る理由になっていないので捨てる
 */
export function verifySkips(out: RankOutput["skips"], candidates: ReadonlyMap<string, Program>, picked: ReadonlySet<string>, copied: CopyCheck): { skips: RankSkip[]; dropped: number } {
	const skips: RankSkip[] = [];
	let dropped = 0;
	for (const s of out) {
		const id = s.id.trim();
		const program = candidates.get(id);
		const reason = tidyReason(s.reason, 120, program?.kind ?? "");
		if (!program || picked.has(id) || skips.some((x) => x.id === id) || skips.length >= MAX_SKIPS || !sentenceOk(reason) || endsWithCheck(reason) || copied(reason)) {
			dropped++;
			continue;
		}
		skips.push({ id, reason });
	}
	return { skips, dropped };
}

/**
 * 類似する団体の照合。gid はモデルに渡した団体だけ、重複は捨てる。説明が空・元の文の写し・日付の言葉を含むものは捨てる。
 * 採択された制度と URL はデータから付ける (モデルの書いた URL は使わない。渡した行の公式ページだけ)
 */
export function verifyPeers(out: RankOutput["peers"], pool: ReadonlyMap<string, PeerGroup>, programs: ReadonlyMap<string, Program>): { peers: RankPeer[]; dropped: number } {
	const peers: RankPeer[] = [];
	const used = new Set<string>();
	let dropped = 0;
	for (const x of out) {
		const g = pool.get(x.gid.trim());
		const what = dropFinalPeriod(cut(x.what, 60));
		const awards = g ? awardsOf(g, programs) : [];
		if (!g || used.has(g.gid) || peers.length >= MAX_PEERS || what === "" || awards.length === 0 || copiesSource(what, [g.org, ...peerTexts(g)]) || relativeDateWords(what).length > 0) {
			dropped++;
			continue;
		}
		used.add(g.gid);
		peers.push({ org: g.org, orgType: g.orgType, what, awards });
	}
	return { peers, dropped };
}

/** 採択先の団体の種類ごとの数 (多い順に 6 つ)。採択先のデータが無い制度は null */
export function winnerTypes(ws: readonly Winner[]): Record<string, number> | null {
	if (ws.length === 0) return null;
	const count = new Map<string, number>();
	for (const w of ws) {
		const t = orgTypeOf(w.org_type) ?? "不明";
		count.set(t, (count.get(t) ?? 0) + 1);
	}
	return Object.fromEntries([...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6));
}

/** モデルに渡す制度の 1 行。winners は近い採択先、all はその制度の採択先の全部 (種類ごとの数だけ渡す) */
export function programLine(j: Judged, winners: readonly Winner[], all: readonly Winner[] = []): Record<string, unknown> {
	const p = j.program;
	// 日が公表されていない締切は、データの日付 (その時期の最後の日) でなく時期を渡す
	const deadline = p.closes === null ? p.dateBasis : p.closesPart === null ? p.closes : formatPartDay(p.closes, p.closesPart);
	const types = winnerTypes(all);
	return {
		id: p.id,
		name: p.name,
		org: p.org,
		kind: p.kind,
		summary: p.summary,
		amount: p.amount,
		pay: PAY_TEXT[p.terms.pay],
		deadline: p.dateBasis === "見込み" ? `${deadline} (前回からの見込み)` : p.dateBasis === "予定" ? `${deadline} (公式ページの予定)` : deadline,
		onlyFor: p.onlyFor,
		givesMoney: p.givesMoney,
		status: j.status === "match" ? "条件に合う" : "未判定",
		unknown: [...new Set(j.verdict.ask.map((m) => ANSWER_LABELS[m.key]))],
		prepare: j.verdict.ready,
		...(types ? { winnersTotal: all.length, winnerTypes: types } : {}),
		winners: winners.map((w) => ({ wid: w.wid, org: w.org, type: w.org_type, year: w.year, project: w.project, summary: cut(w.summary, 160) })),
	};
}
