// おすすめの制度 (/plan)。結果と、選んでいるあいだ (PlanLive.tsx) を出す。
// AI を呼ぶのは、団体の情報の画面の「おすすめの制度を見る」から来て結果が無いか古いときと、この画面のボタンを押したときだけ。
// 選び直しが成功するまで前の結果は消さない (中止・失敗では、前の結果に戻る)。ほかの画面へ移っても選び続ける (src/client/jobs.ts)
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RankCase, RankResponse } from "../../shared/api.ts";
import { aboutDay, deadlineNote, formatDay, jstToday, judgeAll, narrowDown, opensText, type Today } from "../../shared/catalog.ts";
import type { Answers } from "../../shared/gate.ts";
import { awardText, daysLeftText, noticeOf, peerRows, skipRows, splitPicks, type PeerRow, type PlanItem, type PlanNotice } from "../../shared/plan.ts";
import { canRank, orgKey, type Profile } from "../../shared/profile.ts";
import type { Program } from "../../shared/programs.ts";
import { winnersLabel } from "../../shared/resultPages.ts";
import { rankInputKey } from "../../shared/results.ts";
import { useJob } from "../call.ts";
import { rankErrorText, type ErrorText } from "../callErrors.ts";
import { ResultLinks } from "../components/ResultLinks.tsx";
import { findProgram, PROGRAMS } from "../data.ts";
import { requestDraft } from "../draftRequest.ts";
import { useHasDraft } from "../drafts.ts";
import { rankJob } from "../jobs.ts";
import { commitAnswers, useCommitOnLeave } from "../pendingAnswers.ts";
import { takePlanRequest } from "../planRequest.ts";
import { useRank } from "../results.ts";
import { href, isPlainClick } from "../router.ts";
import { getProfile, useProfile } from "../store.ts";
import { FilterNote, PlanWait } from "./PlanLive.tsx";
import { NeedList, ReflectButton, useNeeds } from "./PlanNeeds.tsx";
import "./Plan.css";

const TAKES = "20秒〜1分ほどかかります";
const CHOOSE = "おすすめの制度を選ぶ";
const CHOOSE_AGAIN = "選び直す";
const NOTICE_ID = "plan-notice";

const NOTICES: Record<PlanNotice, ErrorText> = {
	stale: { what: "団体の情報が変わりました。", next: "表示しているのは、変更する前の情報で選んだ結果です。" },
	gone: { what: "前回AIが選んだ制度を表示できません。", next: "制度のデータが更新され、その制度がなくなりました。もう一度選び直してください。" },
	expired: { what: "前回AIが選んだ「応募をおすすめする制度」は、すべて締切が過ぎました。", next: "選び直すと、受付が終わっていない制度から選びます。" },
};

export function Plan() {
	const profile = useProfile();
	const saved = useRank(profile);
	const run = useJob(rankJob(profile));
	const hasDraft = useHasDraft(profile);
	const box = useRef<HTMLElement>(null);
	useCommitOnLeave();
	const start = () => {
		// 開いたままの欄で選んだ答えも入れてから選ぶ
		commitAnswers();
		run.start(getProfile());
	};

	// 団体の情報の画面で押した意図。1 回で使い切り、結果が無いか古いときだけ選び始める
	const [wanted, setWanted] = useState(takePlanRequest);
	useLayoutEffect(() => {
		if (!wanted || saved.status === "loading") return;
		setWanted(false);
		// 選んでいる途中で団体の情報を変えて、もう一度押したときは、変えた後の情報で選び直す
		if (run.state.status === "running" && run.req && rankInputKey(run.req) !== rankInputKey(profile) && canRank(profile)) run.cancel();
		if (canRank(profile) && (saved.status === "none" || (saved.status === "ready" && saved.stale))) start();
	}, [wanted, saved.status]);

	// 待つ画面と結果が入れ替わったら、見出しから続けられるようにする。中止・失敗のときは、もう一度選ぶボタンから
	const { state } = run;
	const shown = useRef(state.status);
	useEffect(() => {
		if (shown.current === state.status) return;
		const back = state.status === "failed" || (state.status === "idle" && state.cancelled);
		shown.current = state.status;
		const again = back ? box.current?.querySelector<HTMLElement>(`[aria-describedby="${NOTICE_ID}"]`) : null;
		(again ?? box.current?.querySelector<HTMLElement>("h1"))?.focus({ preventScroll: true });
		scrollTo(0, 0);
	}, [state]);

	const body = () => {
		if (state.status === "running") return <PlanWait startedAt={state.startedAt} progress={state.progress} takes={TAKES} onCancel={run.cancel} />;
		if (saved.status === "loading" || wanted) return <Title>おすすめの制度</Title>;
		if (saved.status === "error") {
			return (
				<section>
					<Title>おすすめの制度</Title>
					<p class="pl-lead">見本を読み込めませんでした。ページを再読み込みしてください。</p>
				</section>
			);
		}
		const failed = state.status === "failed" ? rankErrorText(state.error) : null;
		const cancelled = state.status === "idle" && state.cancelled;
		const props = { ready: canRank(profile), failed, onStart: start };
		if (saved.status === "none") return <None {...props} cancelled={cancelled ? { what: "制度を選ぶのを中止しました。", next: "" } : null} />;
		return (
			<Result
				// 団体が入れ替わったら、前の団体の項目を開いたままにしない
				key={orgKey(profile)}
				{...props}
				cancelled={cancelled ? { what: "選び直しを中止しました。", next: "" } : null}
				rank={saved.rank}
				stale={saved.stale}
				profile={profile}
				hasDraft={hasDraft}
			/>
		);
	};
	return (
		<main class="desk" ref={box} aria-busy={saved.status === "loading"} data-kt-stage={state.status === "running" ? "" : undefined}>
			<article class="paper wide">{body()}</article>
		</main>
	);
}

const Title = ({ children }: { children: ComponentChildren }) => (
	<h1 class="pl-h1" tabIndex={-1}>
		{children}
	</h1>
);

interface StartProps {
	/** AI に渡す情報が足りている */
	ready: boolean;
	failed: ErrorText | null;
	cancelled: ErrorText | null;
	onStart: () => void;
}

/** 結果や説明の上に出す知らせと、選ぶボタン。情報が足りなければ団体の情報へ案内する */
function Notice({ ready, failed, cancelled, onStart, more }: StartProps & { more: ErrorText | null }) {
	const lines = [failed, cancelled, more].filter((x) => x !== null);
	if (lines.length === 0) return null;
	return (
		<div class="pl-notice">
			<div id={NOTICE_ID} class="st" role={failed ? "alert" : cancelled ? "status" : undefined}>
				{lines.map((l) => (
					<div key={l.what}>
						<strong>{l.what}</strong>
						{l.next}
					</div>
				))}
				{!ready && <div>選び直すには、事業の内容か、助成金を使いたい費用を入力してください。</div>}
			</div>
			{ready ? (
				<button type="button" class="btn" aria-describedby={NOTICE_ID} onClick={onStart}>
					{CHOOSE_AGAIN}
				</button>
			) : (
				<a class="btn" href="/profile">
					団体の情報を入力
				</a>
			)}
		</div>
	);
}

/** まだ結果が無いとき */
function None({ ready, failed, cancelled, onStart }: StartProps) {
	const line = failed ?? cancelled;
	return (
		<section class="pl-none">
			<Title>おすすめの制度</Title>
			{line && (
				<div id={NOTICE_ID} class="pl-notice" role={failed ? "alert" : "status"}>
					<div>
						<strong>{line.what}</strong>
						{line.next}
					</div>
				</div>
			)}
			{ready ? (
				<>
					<p class="pl-lead">団体の情報をもとに、応募をおすすめする制度をAIが選び、その理由も表示します。{TAKES}。</p>
					<button type="button" class="btn" aria-describedby={line ? NOTICE_ID : undefined} onClick={onStart}>
						{CHOOSE}
					</button>
				</>
			) : (
				<>
					<p class="pl-lead">事業の内容か、助成金を使いたい費用を入力すると、おすすめの制度を見られます。</p>
					<a class="btn" href="/profile">
						団体の情報を入力
					</a>
				</>
			)}
		</section>
	);
}

interface ResultProps extends StartProps {
	rank: RankResponse;
	stale: boolean;
	profile: Profile;
	hasDraft: (programId: string) => boolean;
}

function Result({ rank, stale, profile, hasDraft, ...start }: ResultProps) {
	const { answers } = profile;
	const today = jstToday(new Date());
	const picks = splitPicks(rank.picks, findProgram, answers, today);
	const notice = noticeOf(rank.picks, picks, stale);
	const peers = peerRows(rank.peers, rank.skips, findProgram, answers, today);
	const skips = skipRows(rank.skips, findProgram);
	const none = picks.now.length + picks.next.length === 0;
	return (
		<>
			<Notice {...start} more={notice && NOTICES[notice]} />
			{none && (rank.picks.length === 0 ? <Empty stale={stale} answers={answers} today={today} onStart={start.onStart} /> : <Title>おすすめの制度</Title>)}
			{picks.now.length > 0 && (
				<section>
					<div class="pl-head">
						<div>
							<Title>応募をおすすめする制度</Title>
							<p class="sub pl-order">AIがすすめる順に並べています。締切の早い順は、「スケジュール」の画面で見られます。</p>
						</div>
						<ScheduleLink />
					</div>
					{picks.now.map((x) => (
						<NowItem key={x.program.id} profile={profile} x={x} todayIso={today.iso} hasDraft={hasDraft(x.program.id)} />
					))}
				</section>
			)}
			{picks.next.length > 0 && (
				<section>
					{picks.now.length > 0 ? (
						<h2 class="pl-h2">次回の募集に向けて準備する制度</h2>
					) : (
						<div class="pl-head">
							<Title>次回の募集に向けて準備する制度</Title>
							<ScheduleLink />
						</div>
					)}
					<NextTable items={picks.next} profile={profile} hasDraft={hasDraft} />
				</section>
			)}
			{peers.length > 0 && (
				<section>
					<h2 class="pl-h2">類似する団体が採択された制度</h2>
					<PeerTable rows={peers} />
				</section>
			)}
			{skips.length > 0 && (
				<section>
					<h2 class="pl-h2">今回は見送りをおすすめする制度</h2>
					<table class="t">
						<thead>
							<tr>
								<th scope="col" style={{ width: "45%" }}>
									制度
								</th>
								<th scope="col" style={{ width: "55%" }}>
									理由
								</th>
							</tr>
						</thead>
						<tbody>
							{skips.map((s) => (
								<tr key={s.program.id}>
									<th scope="row">
										<ProgramLink p={s.program} />
									</th>
									<td data-l="理由">{s.reason}</td>
								</tr>
							))}
						</tbody>
					</table>
				</section>
			)}
		</>
	);
}

const ScheduleLink = () => (
	<a class="btn btn2" href="/schedule">
		スケジュールを見る
	</a>
);

const ProgramLink = ({ p }: { p: Program }) => (
	<a class="pl-link" href={href({ name: "detail", id: p.id })}>
		{p.name}
	</a>
);

/** 採択先の名前。結果を確かめられる公式ページがあればリンクにする */
const OrgName = ({ org, url }: { org: string; url: string | null }) =>
	url ? (
		<a href={url} target="_blank" rel="noopener noreferrer">
			{org}
		</a>
	) : (
		<>{org}</>
	);

/** おすすめが 0 件のとき: 条件で絞った結果と、次にできること */
function Empty({ stale, answers, today, onStart }: { stale: boolean; answers: Answers; today: Today; onStart: () => void }) {
	const { filter } = narrowDown(judgeAll(PROGRAMS, answers, today), answers, today);
	return (
		<section class="pl-none">
			<Title>おすすめする制度が見つかりませんでした</Title>
			{/* 古い結果の理由は、変えた後の情報からは出せない */}
			{!stale && <FilterNote filter={filter} />}
			<p class="pl-lead">団体の情報を修正して選び直すか、すべての制度の一覧から探してください。</p>
			<div class="pl-acts">
				<a class="btn" href="/profile">
					団体の情報を修正
				</a>
				<a class="btn btn2" href="/search">
					制度を探す
				</a>
				{!stale && filter.candidates > 0 && (
					<button type="button" class="btn btn2" onClick={onStart}>
						{CHOOSE_AGAIN}
					</button>
				)}
			</div>
		</section>
	);
}

const casesLabel = (p: Program): string => (p.kind === "賞" ? "類似の受賞・最終候補の事例" : "類似の採択事例");

function NowItem({ profile, x, todayIso, hasDraft }: { profile: Profile; x: PlanItem; todayIso: string; hasDraft: boolean }) {
	const { pick, program: p, deadline, canDraft } = x;
	const needs = useNeeds(profile, x, hasDraft);
	const left = daysLeftText(p.closes, todayIso);
	const opens = opensText(p, todayIso, true);
	const otherYear = p.closes !== null && p.closes.slice(0, 4) !== todayIso.slice(0, 4);
	return (
		<article class="pl-prog">
			<div>
				{/* 今年でなければ、年を大きい字の上に添える */}
				{otherYear && <div class="sub">{p.closes?.slice(0, 4)}年</div>}
				<div class="mh pl-date">{p.closes === null ? deadline.text : formatDay(p.closes, p.closes)}</div>
				<div class="sub">
					{p.closes !== null && "締切"}
					{left && (
						<>
							<br />
							{left}
						</>
					)}
					{opens !== null && (
						<>
							<br />
							受付開始 {opens}
						</>
					)}
				</div>
			</div>
			<div class="st pl-main">
				<div>
					<h3 class="mh pl-name">{p.name}</h3>
					<div class="sub">{p.org}</div>
				</div>
				<div class="b">{p.amount}</div>
				<ul>
					{pick.reasons.map((r) => (
						<li key={r}>{r}</li>
					))}
				</ul>
			</div>
			<dl>
				{!needs.empty && (
					<>
						<dt>応募までに準備すること</dt>
						<dd class="pl-needs">
							<NeedList needs={needs} />
						</dd>
					</>
				)}
				{pick.cases.length > 0 && (
					<>
						<dt>{casesLabel(p)}</dt>
						{pick.cases.map((c) => (
							<dd key={`${c.org}-${c.year}`} class="pl-case">
								<Case c={c} />
							</dd>
						))}
					</>
				)}
				{p.resultPages.length > 0 && (
					<>
						<dt>{winnersLabel(p.kind)}</dt>
						<dd>
							<ResultLinks p={p} />
						</dd>
					</>
				)}
			</dl>
			<div class="pl-go">
				{needs.reflect && <ReflectButton reflect={needs.reflect} />}
				{(hasDraft || canDraft) && (
					<a
						class={needs.reflect ? "btn btn2" : "btn"}
						href={href({ name: "draft", id: p.id })}
						onClick={(e) => {
							// 開いたままの欄で選んだ答えも使って作る
							commitAnswers();
							if (!hasDraft && isPlainClick(e)) requestDraft(p.id);
						}}
					>
						{hasDraft ? "下書きを見る" : "下書きを作る"}
					</a>
				)}
				<a class="btn btn2" href={href({ name: "detail", id: p.id })}>
					詳細を見る
				</a>
			</div>
		</article>
	);
}

function Case({ c }: { c: RankCase }) {
	return (
		<>
			<span class="b">
				<OrgName org={c.org} url={c.url} />
			</span>
			<br />
			{c.what}
			<br />
			<span class="sub">
				{c.year}年 {c.result}
			</span>
		</>
	);
}

function NextTable({ items, profile, hasDraft }: { items: readonly PlanItem[]; profile: Profile; hasDraft: (programId: string) => boolean }) {
	return (
		<table class="t">
			<thead>
				<tr>
					<th scope="col" style={{ width: "26%" }}>
						制度
					</th>
					<th scope="col" style={{ width: "16%" }}>
						締切
					</th>
					<th scope="col" style={{ width: "18%" }}>
						金額
					</th>
					<th scope="col" style={{ width: "20%" }}>
						過去の採択先
					</th>
					<th scope="col" style={{ width: "20%" }}>
						応募までに準備すること
					</th>
				</tr>
			</thead>
			<tbody>
				{items.map((x) => (
					<NextRow key={x.program.id} x={x} profile={profile} hasDraft={hasDraft(x.program.id)} />
				))}
			</tbody>
		</table>
	);
}

/** まだ書いていない準備することは箇条書きにする。募集が終わってこの表に移る前に書いた内容は、ここでも見られて直せる */
function NextRow({ profile, x, hasDraft }: { profile: Profile; x: PlanItem; hasDraft: boolean }) {
	const { pick, program: p, deadline: d } = x;
	const needs = useNeeds(profile, x, hasDraft, true);
	return (
		<tr>
			<th scope="row">
				<ProgramLink p={p} />
				<ul class="pl-reasons">
					{pick.reasons.map((r) => (
						<li key={r}>{r}</li>
					))}
				</ul>
			</th>
			<td data-l="締切">
				<span class={d.closed ? "off" : undefined}>{aboutDay(d)}</span>
				{deadlineNote(d) !== null && <div class="sub">{deadlineNote(d)}</div>}
			</td>
			<td data-l="金額">{p.amount}</td>
			<td data-l={pick.cases.length + p.resultPages.length > 0 ? winnersLabel(p.kind) : undefined}>
				{pick.cases.length > 0 && <div class="sub">{casesLabel(p)}</div>}
				{pick.cases.map((c) => (
					<div key={`${c.org}-${c.year}`} class="pl-case">
						<OrgName org={c.org} url={c.url} />
						<div class="sub">{c.what}</div>
					</div>
				))}
				{p.resultPages.length > 0 && (
					<div class="pl-results">
						<ResultLinks p={p} />
					</div>
				)}
			</td>
			<td data-l={needs.empty && !needs.reflect ? undefined : "応募までに準備すること"}>
				{(needs.answers.length + needs.prep.length > 0 || needs.reflect) && (
					<div class="pl-needs">
						<NeedList needs={needs} />
						{needs.reflect && <ReflectButton reflect={needs.reflect} />}
					</div>
				)}
				{needs.plain.length > 0 && (
					<ul class="pl-lacking">
						{needs.plain.map((item) => (
							<li key={item}>{item}</li>
						))}
					</ul>
				)}
			</td>
		</tr>
	);
}

/** 1 つの採択を 1 行にし、応募可否が隣に並ぶようにする (団体名は行をまたぐ) */
function PeerTable({ rows }: { rows: readonly PeerRow[] }) {
	return (
		<table class="t">
			<thead>
				<tr>
					<th scope="col" style={{ width: "34%" }}>
						団体
					</th>
					<th scope="col" style={{ width: "38%" }}>
						採択された制度
					</th>
					<th scope="col" style={{ width: "28%" }}>
						あなたの団体の応募可否
					</th>
				</tr>
			</thead>
			<tbody>
				{rows.map((r) =>
					r.awards.map(({ award, program, status, reason, closed, skipped }, i) => (
						<tr key={`${r.org}-${program.id}-${award.year}`} class={i < r.awards.length - 1 ? "pl-more" : undefined}>
							{i === 0 && (
								<th scope="rowgroup" rowSpan={r.awards.length}>
									<OrgName org={r.org} url={r.url} />
									<div class="sub pl-what">{r.what}</div>
								</th>
							)}
							<td data-l="採択された制度">
								<ProgramLink p={program} />
								<span class="pl-award">
									（
									{award.url && award.url !== r.url ? (
										<a href={award.url} target="_blank" rel="noopener noreferrer">
											{awardText(award)}
										</a>
									) : (
										awardText(award)
									)}
									）
								</span>
							</td>
							<td data-l="あなたの団体の応募可否">
								{status === "match" && <span class="ok">条件に合う</span>}
								{status === "undecided" && "未判定"}
								{status === "advance" && "立て替えが必要"}
								{status === "excluded" && <span class="off">対象外</span>}
								{reason && <div class="sub">{reason}</div>}
								{closed && <div class="sub">今回の受付は終了</div>}
								{skipped && <div class="sub">今回は見送りをおすすめ</div>}
							</td>
						</tr>
					)),
				)}
			</tbody>
		</table>
	);
}
