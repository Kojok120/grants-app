// 見本の団体の AI の結果を作る流れ。scripts/make-sample.ts が本物のモデルで呼び、テストは偽物のモデルで呼ぶ。
// 架空のページ → read-hp → 団体の情報 → rank → おすすめの上位の下書き → 1 件目の修正を 1 往復
import { z } from "zod";
import { DraftRequestSchema, RankRequestSchema, type DraftRequest, type Progress } from "../../src/shared/api.ts";
import { deadlineView, judgeAll, jstToday, type Judged } from "../../src/shared/catalog.ts";
import type { Status } from "../../src/shared/gate.ts";
import { profileFromHp, type Profile } from "../../src/shared/profile.ts";
import type { Program } from "../../src/shared/programs.ts";
import { draftRequestOf, rankRequestOf } from "../../src/shared/results.ts";
import { SampleSchema, type Sample } from "../../src/shared/sample.ts";
import { runDraft } from "../../worker/api/draft.ts";
import { prepareRank, runRank } from "../../worker/api/rank.ts";
import { readHpCore } from "../../worker/api/readHp.ts";
import { ModelError, type ModelCaller } from "../../worker/claude.ts";
import type { Page } from "../../worker/lib/hp.ts";
import { estimateCost, type Family } from "../../worker/lib/pricing.ts";
import type { Winner } from "../../worker/lib/rank.ts";
import type { RunScope } from "../../worker/metered.ts";

/** 架空のホームページ (scripts/sample/hp-pages.json)。crawl を通さずに readHpCore に渡す */
export const PagesSchema = z.array(z.object({ url: z.string().url(), title: z.string(), text: z.string().min(1) }).strict()).min(1);

/** 下書きを作る数 (おすすめの上位から) */
export const DRAFTS = 3;
/** 1 件目の下書きに頼む修正 (画面の「話しながら直す」の見本) */
export const REVISE_INSTRUCTION = "事業の概要を、最初の2文で誰に何をするかが伝わるように修正してください";

export class BudgetError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "BudgetError";
	}
}

/** 作った結果が SampleSchema に合わない。raw は確かめるための結果 (額をかけて作ったので捨てない) */
export class SampleShapeError extends Error {
	readonly raw: unknown;
	readonly issues: readonly z.core.$ZodIssue[];
	constructor(raw: unknown, issues: readonly z.core.$ZodIssue[]) {
		super(`見本の形が違う (${issues.length} 件): ${issues[0]?.path.join(".") ?? ""} ${issues[0]?.message ?? ""}`);
		this.name = "SampleShapeError";
		this.raw = raw;
		this.issues = issues;
	}
}

/**
 * 額の上限つきのモデル。呼ぶ前に「使った額 + 次の呼び出しの最大の見込み (出力を max_tokens まで使う)」が上限を超えるなら呼ばずに止める。
 * 失敗した呼び出しの額が分からないときは、見込みの額を使ったとみなす
 */
export function budgetedCaller(inner: ModelCaller, budgetUsd: number): { caller: ModelCaller; spent: () => number } {
	let spent = 0;
	return {
		spent: () => spent,
		caller: {
			async call(req) {
				const estimate = estimateCost(req.family, req.system.length + req.user.length, req.maxTokens);
				if (spent + estimate > budgetUsd) {
					throw new BudgetError(`上限 ${budgetUsd.toFixed(2)} USD を超えそうなので止めた (使った額 ${spent.toFixed(3)} USD、次の ${req.endpoint} の最大の見込み ${estimate.toFixed(3)} USD)`);
				}
				try {
					const r = await inner.call(req);
					spent += r.costUsd;
					return r;
				} catch (e) {
					spent += e instanceof ModelError && e.costUsd !== null ? e.costUsd : estimate;
					throw e;
				}
			},
		},
	};
}

export interface SampleInput {
	/** 架空のホームページ (最初が入口のページ) */
	pages: readonly Page[];
	programs: readonly Program[];
	winners: ReadonlyMap<string, readonly Winner[]>;
	caller: ModelCaller;
	/** cloudflare.config.ts の MODEL_* と同じ系統 */
	families: { read: Family; rank: Family; draft: Family };
	now: Date;
	/** 進み具合を人に見せる (段階が変わったときだけ呼ぶ) */
	log?: (line: string) => void;
}

/** 進み具合を、段階か数が変わったときだけ 1 行にする */
function loggingScope(name: string, log: ((line: string) => void) | undefined): RunScope {
	let last = "";
	return {
		signal: new AbortController().signal,
		progress(p: Progress) {
			if (!log) return;
			const count = "done" in p ? ` ${p.done}/${p.total ?? "?"}` : "";
			const line = `[${name}] ${p.stage}${count}`;
			if (line !== last) log(line);
			last = line;
		},
	};
}

/** 見本の団体の仮定: ホームページからは読まない費用の立て替えは「難しい」とする */
export function sampleProfile(fromHp: Profile): Profile {
	return { ...fromHp, answers: { ...fromHp.answers, can_advance_money: false }, source: "sample" };
}

export async function buildSample(input: SampleInput): Promise<Sample> {
	const { pages, programs, caller, families, now, log } = input;
	const url = pages[0]?.url;
	if (url === undefined) throw new Error("ページが無い");
	const read = await readHpCore(pages, caller, families.read, loggingScope("read-hp", log));
	const profile = sampleProfile(profileFromHp(read.body, url));

	const prep = prepareRank({ request: RankRequestSchema.parse(rankRequestOf(profile)), programs, winners: input.winners, now });
	const rank = await runRank(prep, caller, families.rank, loggingScope("rank", log));

	const byId = new Map(programs.map((p) => [p.id, p]));
	const draftReq = (programId: string, extra: Partial<DraftRequest> = {}): DraftRequest => DraftRequestSchema.parse({ ...draftRequestOf(profile, programId), ...extra });
	const program = (id: string): Program => {
		const p = byId.get(id);
		if (!p) throw new Error(`制度が無い: ${id}`);
		return p;
	};
	const drafts = [];
	for (const [i, pick] of rank.body.picks.slice(0, DRAFTS).entries()) {
		const r = await runDraft(draftReq(pick.id), program(pick.id), now, caller, families.draft, loggingScope(`draft ${i + 1}`, log));
		drafts.push(r.body);
	}
	const first = drafts[0];
	if (!first) throw new Error("おすすめが 0 件で、下書きを作れない");
	const revised = await runDraft(
		draftReq(first.draft.programId, { draft: first.draft, instruction: REVISE_INSTRUCTION }),
		program(first.draft.programId),
		now,
		caller,
		families.draft,
		loggingScope("revise", log),
	);

	const raw = {
		createdAt: jstToday(now).iso,
		url,
		readHp: read.body,
		profile,
		rank: rank.body,
		drafts,
		revision: { instruction: REVISE_INSTRUCTION, response: revised.body },
	};
	const checked = SampleSchema.safeParse(raw);
	if (!checked.success) throw new SampleShapeError(raw, checked.error.issues);
	return checked.data;
}

const STATUS_LABELS: Record<Status, string> = { match: "条件に合う", undecided: "未判定", advance: "立て替えが必要", excluded: "対象外" };

/** 類似する団体が採択された制度に、この団体が応募できるか (画面と同じく programs.json と判定で出す) */
function statusLabel(judged: readonly Judged[], programId: string): string {
	const j = judged.find((x) => x.program.id === programId);
	return j ? STATUS_LABELS[j.status] : "制度なし";
}

function peersLine(s: Sample, judged: readonly Judged[]): string {
	const awards = s.rank.peers.flatMap((p) => p.awards);
	const n = (st: Status): number => awards.filter((a) => judged.find((j) => j.program.id === a.programId)?.status === st).length;
	return `類似する団体: ${s.rank.peers.length} 団体、採択された制度 ${awards.length} 件 (この団体が 条件に合う ${n("match")} / 未判定 ${n("undecided")} / 立て替えが必要 ${n("advance")} / 対象外 ${n("excluded")})`;
}

/** 作った見本の要約 (作り直した人が中身を確かめる用) */
export function describeSample(s: Sample, programs: readonly Program[], now: Date): string[] {
	const today = jstToday(now);
	const judged = judgeAll(programs, s.profile.answers, today);
	const n = (st: string): number => judged.filter((j) => j.status === st).length;
	const byId = new Map(programs.map((p) => [p.id, p]));
	const name = (id: string): string => byId.get(id)?.name ?? id;
	const paragraphs = (d: Sample["drafts"][number]) => d.draft.sections.flatMap((sec) => sec.paragraphs.map((p) => ({ key: sec.key, p })));
	const lines = [
		`作った日: ${s.createdAt}`,
		`read-hp: ${s.readHp.model}${s.readHp.fallback ? " (fallback)" : ""}、捨てた値 ${s.readHp.dropped.map((d) => `${d.key}:${d.reason}`).join(", ") || "なし"}`,
		`団体の情報: ${s.profile.orgName ?? "(名前なし)"} ${JSON.stringify(s.profile.answers)}`,
		`判定: 条件に合う ${n("match")} / 未判定 ${n("undecided")} / 立て替えが必要 ${n("advance")} / 対象外 ${n("excluded")} (全 ${programs.length} 件)`,
		`rank: ${s.rank.model}、候補 ${s.rank.candidates} 件、おすすめ ${s.rank.picks.length} 件`,
		...s.rank.picks.flatMap((p, i) => {
			const prog = byId.get(p.id);
			const d = prog ? deadlineView(prog, today.iso, false) : null;
			return [
				`  ${i + 1}. ${name(p.id)} (締切 ${d ? `${d.text}${d.estimated ? " 見込み" : ""}` : "?"}) 事例 ${p.cases.length} 件`,
				...p.reasons.map((r) => `     理由: ${r}`),
				`     応募までに準備すること: ${p.lacking.join(" / ") || "なし"}`,
			];
		}),
		`見送り: ${s.rank.skips.length} 件`,
		...s.rank.skips.map((x) => `  - ${name(x.id)}: ${x.reason}`),
		peersLine(s, judged),
		...s.rank.peers.map((p) => `  - ${p.org} (${p.orgType ?? "種類不明"}) ${p.what}: ${p.awards.map((a) => `${name(a.programId)} ${a.year}年 ${a.result} [${statusLabel(judged, a.programId)}]`).join(" / ")}`),
		...s.drafts.map((d, i) => {
			const ps = paragraphs(d);
			const blanks = ps.reduce((a, x) => a + x.p.blanks.length, 0);
			const flagged = ps.filter((x) => x.p.flagged).length;
			return `下書き ${i + 1}: ${name(d.draft.programId)} (${d.model}) 要入力 ${blanks}、印 ${flagged} 段落、題の印 ${d.draft.headFlags.numbers.length + d.draft.headFlags.names.length}`;
		}),
		`修正: 変えた段落 ${s.revision.response.changes?.length ?? 0} (${s.revision.response.model})`,
	];
	return lines;
}
