// AI の呼び出し (ホームページの読み取り・おすすめ・下書きの作成と修正) を、画面でなくアプリが持つ。
// ほかの画面へ移っても続き、終わったら結果をブラウザの中 (localStorage) に置く。タブを閉じる・再読み込みすると中止される。
// - おすすめと下書きは、自分の団体と見本の団体で別に持つ (見本を試しているあいだも、自分の団体の処理は裏で続く。見本をやめたら見本の処理は中止する)
// - 下書きは制度ごとに持つ (何件か同時に作れる)
// - 上の帯に出す知らせは notices.ts (何を出すか) と components/JobBar.tsx (見た目)
import { useEffect, useState } from "preact/hooks";
import type { DraftPreview, DraftResponse, RankPreview, RankResponse, ReadHpPreview, ReadHpResponse } from "../shared/api.ts";
import { applyRevision, currentDraft, storeDraft, type StoredDraft } from "../shared/draftDoc.ts";
import { prepChanges, prepRequest, reflectInstruction, writtenPrep, type PrepChange, type PrepEntry } from "../shared/prep.ts";
import { orgKey, type Profile } from "../shared/profile.ts";
import { draftInputKey, draftRequestOf, rankRequestOf } from "../shared/results.ts";
import { draft as callDraft, rank as callRank, readHp as callReadHp } from "./api.ts";
import type { Attachment } from "./attachments.ts";
import { createJob, type Job } from "./call.ts";
import { saveDraft } from "./drafts.ts";
import type { JobStatus } from "./notices.ts";
import { adoptHp, hpLosesEdits, leaveSample } from "./org.ts";
import { getPrep, isMyDraft } from "./prep.ts";
import { saveRank } from "./results.ts";
import { href, navigate, parse } from "./router.ts";
import { ownProfileSlot, sampleTrialSlot } from "./store.ts";

const now = (): string => new Date().toISOString();

/** 知らせの元になるもの (中身の型によらない部分) */
type AnyJob = Pick<Job<never, unknown, unknown>, "state" | "fresh" | "held" | "subscribe">;
interface Entry extends Pick<JobStatus, "kind" | "sample" | "programId"> {
	job: AnyJob;
}
const entries: Entry[] = [];
const watchers = new Set<() => void>();
function register<J extends AnyJob>(entry: Omit<Entry, "job">, job: J): J {
	entries.push({ ...entry, job });
	job.subscribe(() => {
		for (const f of [...watchers]) f();
	});
	return job;
}

// ---- ホームページの読み取り (いつも自分の団体)
export interface HpReq {
	url: string;
	/** 始めたときの自分の団体の情報。待つあいだに書き換えたかを見る */
	before: Profile | null;
}
const same = (a: Profile | null, b: Profile | null): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
/** 読み取った内容を入れる前に聞くか: 待つあいだに自分の団体の情報を書き換えたか、手で直した所が失われる */
const mustAsk = (res: ReadHpResponse, req: HpReq): boolean => !same(ownProfileSlot.get(), req.before) || hpLosesEdits(res, req.url);

export const hpJob = register(
	{ kind: "hp", sample: false, programId: null },
	createJob<HpReq, ReadHpResponse, ReadHpPreview>(
		({ url }, opts) => callReadHp({ url }, opts),
		(res, req) => {
			const here = parse(location.pathname).name === "main";
			// 手で直した情報を黙って消さない (聞く所は、入口なら Main.tsx、ほかの画面なら上の帯)。見本を見ている途中で、画面を自分の団体に替えない
			if (mustAsk(res, req) || (!here && sampleTrialSlot.get() !== null)) return "hold";
			adoptHp(res, req.url);
			if (here) navigate(href({ name: "profile" }));
		},
	),
);

export function startHp(url: string): void {
	hpJob.start({ url, before: ownProfileSlot.get() });
}
/** 取っておいた読み取りの結果を使う前に、置き換えてよいかを聞くか */
export function hpAsks(): boolean {
	const res = hpJob.held();
	const req = hpJob.req();
	return res !== null && req !== null && mustAsk(res, req);
}
/** 取っておいた読み取りの結果を使い、団体の情報の画面へ */
export function acceptHp(): void {
	const res = hpJob.held();
	const req = hpJob.req();
	if (res === null || req === null) return;
	adoptHp(res, req.url);
	hpJob.drop();
	navigate(href({ name: "profile" }));
}
/** 入口の画面で「今の情報のまま使う」を押した。取っておいた結果を捨て、自分の団体の情報の画面へ (見本を試していればやめる) */
export function keepOwn(): void {
	hpJob.drop();
	leaveSample();
	navigate(href({ name: "profile" }));
}

// ---- おすすめの制度
type RankJob = Job<Profile, RankResponse, RankPreview>;
const rankJobOf = (sample: boolean): RankJob =>
	register(
		{ kind: "rank", sample, programId: null },
		// 団体の情報のまま渡し、結果を、選び始めたときの団体の情報と一緒に置く
		createJob<Profile, RankResponse, RankPreview>((p, opts) => callRank(rankRequestOf(p), opts), (res, p) => saveRank(p, res), sample),
	);
const ownRank = rankJobOf(false);
const sampleRank = rankJobOf(true);
export const rankJob = (p: Pick<Profile, "source">): RankJob => (p.source === "sample" ? sampleRank : ownRank);

// ---- 応募書類の下書き
export interface CreateReq {
	profile: Profile;
	programId: string;
	/** 「応募までに準備すること」に書いた内容 (writtenPrep)。できた下書きに、反映済みとして残す */
	prep: PrepEntry[];
}
export interface ReviseReq {
	profile: Profile;
	/** 送ったときの下書き。返事はこれに当てる */
	draft: StoredDraft;
	instruction: string;
	/** 添付した資料の文字 (joinMaterial) */
	material: string | undefined;
	/** 入力欄にあったもの。中止・失敗のときに戻す */
	typed: string;
	items: readonly Attachment[];
	/** 「応募までに準備すること」に書いた内容 (writtenPrep) */
	prep: PrepEntry[];
	/** 「入力を下書きに反映する」で反映するもの。修正が成功したら、prep を反映済みにする。ほかの修正では null */
	reflects: PrepChange[] | null;
}
export interface DraftJobs {
	create: Job<CreateReq, DraftResponse, DraftPreview>;
	revise: Job<ReviseReq, DraftResponse, DraftPreview>;
}
const drafts = new Map<string, DraftJobs>();
export function draftJobs(p: Pick<Profile, "source">, programId: string): DraftJobs {
	const sample = p.source === "sample";
	const key = `${sample ? "sample" : "own"} ${programId}`;
	let jobs = drafts.get(key);
	if (!jobs) {
		jobs = {
			create: register(
				{ kind: "draft", sample, programId },
				createJob<CreateReq, DraftResponse, DraftPreview>(
					(q, opts) => callDraft({ ...draftRequestOf(q.profile, q.programId), ...prepRequest(q.prep) }, opts),
					(res, q) => saveDraft(q.profile, { ...storeDraft(res.draft, draftInputKey(q.profile), now()), org: orgKey(q.profile), prep: q.prep }),
					sample,
				),
			),
			revise: register(
				{ kind: "revise", sample, programId },
				createJob<ReviseReq, DraftResponse, DraftPreview>(
					({ profile, draft, instruction, material, prep, reflects }, opts) => callDraft({ ...draftRequestOf(profile, draft.programId), ...prepRequest(prep, reflects ?? []), draft: currentDraft(draft), instruction, material }, opts),
					(res, q) =>
						saveDraft(q.profile, {
							...applyRevision(q.draft, q.instruction, res, now(), q.items.map((x) => x.name)),
							...(q.reflects && { org: orgKey(q.profile), prep: q.prep }),
						}),
					sample,
				),
			),
		};
		drafts.set(key, jobs);
	}
	return jobs;
}

/** 「入力を下書きに反映する」。まだ反映していない入力を、修正として AI に頼む。前の団体の下書きには反映しない。その制度の作成か修正が動いているか、反映するものが無ければ何もしない */
export function reflectPrep(profile: Profile, draft: StoredDraft): void {
	if (!isMyDraft(profile, draft)) return;
	const { create, revise } = draftJobs(profile, draft.programId);
	const prep = writtenPrep(getPrep(profile, draft.programId));
	const reflects = prepChanges(prep, draft.prep ?? []);
	if (create.state().status === "running" || revise.state().status === "running" || reflects.length === 0) return;
	revise.start({ profile, draft, instruction: reflectInstruction(reflects), material: undefined, typed: "", items: [], prep, reflects });
}

/** その制度の下書きを今作っているか・修正しているか。useJob と違い、画面を離れても終わりの知らせを片づけない */
export function useDraftBusy(p: Pick<Profile, "source">, programId: string): "create" | "revise" | null {
	const { create, revise } = draftJobs(p, programId);
	const now = () => (create.state().status === "running" ? "create" : revise.state().status === "running" ? "revise" : null);
	const [, set] = useState(now);
	useEffect(() => {
		const f = () => set(now);
		f();
		const offs = [create.subscribe(f), revise.subscribe(f)];
		return () => {
			for (const off of offs) off();
		};
	}, [create, revise]);
	return now();
}

/** 知らせの元。動いている・終わったがまだ見ていない・失敗したものだけ */
export function jobStatuses(): JobStatus[] {
	return entries.flatMap(({ job, ...x }): JobStatus[] => {
		const s = job.state();
		if (s.status === "running") return [{ ...x, state: "running", startedAt: s.startedAt, held: false, asks: false }];
		if (s.status === "failed") return [{ ...x, state: "failed", startedAt: 0, held: false, asks: false }];
		return job.fresh() ? [{ ...x, state: "done", startedAt: 0, held: job.held() !== null, asks: x.kind === "hp" && hpAsks() }] : [];
	});
}
/** どれかが変わるたびに描き直す */
export function useJobStatuses(): JobStatus[] {
	const [, tick] = useState(0);
	useEffect(() => {
		const f = () => tick((n) => n + 1);
		f();
		watchers.add(f);
		return () => void watchers.delete(f);
	}, []);
	return jobStatuses();
}
