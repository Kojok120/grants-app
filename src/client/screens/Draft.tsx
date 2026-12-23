// 応募書類の下書き (/programs/:id/draft)。できた下書きと、作っている途中 (DraftLive.tsx) を出す。
// AI を呼ぶのは、「下書きを作る」から来て下書きが無いときと、この画面のボタン (下書きを作る・作り直す・送信) を押したときだけ。
// 作り直しが成功するまで前の下書きは消さない。修正の中止・失敗では下書きを変えず、依頼の文を入力欄に戻す。
// ほかの画面へ移っても、作成と修正は続く (src/client/jobs.ts)
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isClosed, jstToday } from "../../shared/catalog.ts";
import { undoChange } from "../../shared/draftDoc.ts";
import { advanceText, closedText, draftOffer, type DraftOffer } from "../../shared/fit.ts";
import { gate, type Verdict } from "../../shared/gate.ts";
import { writtenPrep } from "../../shared/prep.ts";
import { canRank } from "../../shared/profile.ts";
import type { Program } from "../../shared/programs.ts";
import { draftInputKey } from "../../shared/results.ts";
import { useAttachments } from "../attachments.ts";
import { useJob } from "../call.ts";
import { DRAFT_KEPT, draftErrorText, type ErrorText } from "../callErrors.ts";
import { findProgram } from "../data.ts";
import { takeDraftRequest } from "../draftRequest.ts";
import { saveDraft, useDraft } from "../drafts.ts";
import { draftJobs } from "../jobs.ts";
import { getPrep, isMyDraft } from "../prep.ts";
import { useRank } from "../results.ts";
import { useProfile } from "../store.ts";
import { DraftChat, WaitingChat } from "./DraftChat.tsx";
import { DraftWait } from "./DraftLive.tsx";
import { DraftPaper, Toc } from "./DraftPaper.tsx";
import "./Draft.css";

const TAKES = "1〜3分ほどかかります";

const NO_VERDICT: Verdict = { out: [], advance: [], ask: [], ready: [] };

interface Props {
	id: string;
	/** 作り始めた・作り終えた (上の帯のダウンロードのボタンを、作っている途中は出さないため) */
	onCreating: (creating: boolean) => void;
}

export function Draft({ id, onCreating }: Props) {
	const program = findProgram(id);
	const profile = useProfile();
	const saved = useDraft(profile, id);
	const jobs = draftJobs(profile, id);
	const create = useJob(jobs.create);
	const revise = useJob(jobs.revise);
	const rank = useRank(profile);
	const listed = rank.status === "ready" && rank.rank.picks.some((x) => x.id === id);
	const box = useRef<HTMLDivElement>(null);
	// 書きかけの依頼の文と添付した資料。作り直しを中止しても消えないように、ここに置く
	const [text, setText] = useState("");
	const attached = useAttachments();
	const prep = () => writtenPrep(getPrep(profile, id));
	const start = () => {
		// 前の修正の失敗は片づける (作り直しをやめて戻ったときに、依頼の文を入力欄に戻し直さない)
		jobs.revise.seen();
		create.start({ profile, programId: id, prep: prep() });
	};
	const today = jstToday(new Date());
	const v = program ? gate(profile.answers, program.terms, program.closes, today.date) : NO_VERDICT;
	const closed = program !== undefined && isClosed(program.closes, today.iso);
	// 応募できない制度では新しく作らない (URL を直に開いたときも)。作ってある下書きは読め、修正もできる
	const offer = draftOffer(v, closed, saved.status === "ready");

	// 前の画面で「下書きを作る」を押した意図。1 回で使い切り、下書きが無いときだけ作り始める
	const [wanted, setWanted] = useState(() => takeDraftRequest(id));
	useLayoutEffect(() => {
		if (!wanted || saved.status === "loading") return;
		setWanted(false);
		// 作っている途中で団体の情報を変えて、もう一度押したときは、変えた後の情報で作り直す
		if (saved.status === "none" && create.state.status === "running" && create.req && draftInputKey(create.req.profile) !== draftInputKey(profile) && canRank(profile)) create.cancel();
		if (saved.status === "none" && program && offer.create && canRank(profile)) start();
	}, [wanted, saved.status]);

	// 待つ画面と書類が入れ替わったら、書類の先頭から続けられるようにする。中止・失敗のときは、もう一度作るボタンから
	const { state } = create;
	const creating = state.status === "running";
	useLayoutEffect(() => {
		onCreating(creating);
		return () => onCreating(false);
	}, [creating]);
	const shownStatus = useRef(state.status);
	useEffect(() => {
		if (shownStatus.current === state.status) return;
		const back = state.status === "failed" || (state.status === "idle" && state.cancelled);
		shownStatus.current = state.status;
		const again = back ? box.current?.querySelector<HTMLElement>(".dr-again") : null;
		(again ?? box.current?.querySelector<HTMLElement>("article"))?.focus({ preventScroll: true });
		scrollTo(0, 0);
	}, [state]);

	if (state.status === "running") {
		return (
			<div class="dr-cols" ref={box}>
				<DraftWait startedAt={state.startedAt} progress={state.progress} takes={TAKES} onCancel={create.cancel} aside={<WaitingChat />} />
			</div>
		);
	}
	const failed = state.status === "failed" ? draftErrorText(state.error) : null;
	const line: ErrorText | null = failed ? { ...failed, next: failed.next + (saved.status === "ready" ? DRAFT_KEPT : "") } : state.status === "idle" && state.cancelled ? { what: "下書きの作成を中止しました。", next: "" } : null;
	const back = line && <NoticeLine alert={state.status === "failed"} {...line} />;
	const fit = program && <Fit v={v} closed={closed} hasDraft={saved.status === "ready"} listed={listed} />;

	if (saved.status !== "ready") {
		return (
			<div ref={box}>
				<main class="desk" aria-busy={saved.status === "loading"}>
					<article class="paper" tabIndex={-1} aria-label="応募書類の下書き">
						<None status={wanted ? "loading" : saved.status} program={program} ready={canRank(profile)} offer={offer} closed={closed} onStart={start}>
							{back}
							{offer.create && fit}
						</None>
					</article>
				</main>
			</div>
		);
	}

	const { draft, stale } = saved;
	const revising = revise.state.status === "running";
	// 修正を待つあいだは、送った版と食い違わないように、元に戻す・作り直すを止める
	const again = program && offer.create && <Again ready={canRank(profile)} disabled={revising} onStart={start} />;
	const againOnTop = stale || line !== null;
	const notice = (
		<>
			{(line || stale) && (
				<div class="dr-notice">
					<div class="st">
						{back}
						{stale && <NoticeLine what="団体の情報を変える前に作った下書きです。" next={`変更した内容は、この下書きには反映されていないことがあります。${offer.create ? "反映するには、変更した内容を「下書きの精度を高める」の欄から伝えるか、下書きを作り直してください。" : "反映するには、変更した内容を「下書きの精度を高める」の欄から伝えてください。"}`} />}
					</div>
					{again}
				</div>
			)}
			{!saved.saved && (
				<div class="dr-notice">
					<NoticeLine alert what="この下書きを、ブラウザに保存できませんでした。" next="このページを閉じるか再読み込みすると、今の内容は消えます。必要な文は、コピーして別の場所に残してください。" />
					<button type="button" class="btn btn2" onClick={() => saveDraft(profile, { ...draft })}>
						もう一度保存する
					</button>
				</div>
			)}
			{!program && (
				<div class="dr-notice">
					<NoticeLine what="この制度は、このサイトに載らなくなりました。" next="今も応募できるかは、制度の公式ページで確認してください。下書きは読めますが、修正の依頼と作り直しはできません。" />
				</div>
			)}
			{fit}
		</>
	);
	return (
		<div class="dr-cols" ref={box}>
			<Toc draft={draft} />
			<DraftPaper
				draft={draft}
				verdict={v}
				notice={notice}
				again={againOnTop ? null : again}
				locked={revising}
				onUndo={(target, undone) => saveDraft(profile, undoChange(draft, target, undone))}
			/>
			<DraftChat
				draft={draft}
				run={revise}
				text={text}
				onText={setText}
				disabled={!program}
				attached={attached}
				// 前の団体の下書きの修正には、今の団体で書いた内容を渡さない
				onSend={(request) => revise.start({ profile, draft, prep: isMyDraft(profile, draft) ? prep() : [], reflects: null, ...request })}
			/>
		</div>
	);
}

const NoticeLine = ({ what, next, alert = false }: ErrorText & { alert?: boolean }) => (
	<div role={alert ? "alert" : undefined}>
		<strong>{what}</strong>
		{next}
	</div>
);

/** 対象外・立て替えが必要・受付終了の知らせ */
function Fit({ v, closed, hasDraft, listed }: { v: Verdict; closed: boolean; hasDraft: boolean; listed: boolean }) {
	const excluded = v.out.length > 0;
	const advance = !excluded && v.advance.length > 0;
	if (!excluded && !advance && !closed) return null;
	const end = closedText(hasDraft);
	return (
		<div class="dr-notice">
			<div class="st">
				{excluded && <NoticeLine what="この制度は、あなたの団体の条件に合いません。" next={`合わない条件：${v.out.map((m) => m.rule).join("、")}`} />}
				{advance && <NoticeLine {...advanceText(listed)} />}
				{closed && <NoticeLine what={end.what} next={excluded ? "" : end.next} />}
			</div>
		</div>
	);
}

/** 作り直す。前のやりとりと修正が消えるので、画面の中で確かめてから始める */
function Again({ ready, disabled, onStart }: { ready: boolean; disabled: boolean; onStart: () => void }) {
	const [asking, setAsking] = useState(false);
	const group = useRef<HTMLDivElement>(null);
	const opener = useRef<HTMLButtonElement>(null);
	const was = useRef(false);
	useEffect(() => {
		if (asking) group.current?.focus();
		else if (was.current) opener.current?.focus();
		was.current = asking;
	}, [asking]);
	if (!ready) {
		return (
			<div class="sub">
				作り直すには、事業の内容か、助成金を使いたい費用を入力してください。<a href="/profile">団体の情報を入力</a>
			</div>
		);
	}
	if (!asking) {
		return (
			<button type="button" class="btn btn2 dr-again" ref={opener} disabled={disabled} onClick={() => setAsking(true)}>
				作り直す
			</button>
		);
	}
	return (
		<div class="dr-confirm" role="group" aria-label="作り直しの確認" tabIndex={-1} ref={group}>
			<p>新しい下書きができると、今の下書きと、これまでの修正の依頼と返事は消えます。今の下書きを残したいときは、先にWord形式でダウンロードしてください。</p>
			<div class="dr-btns">
				<button type="button" class="btn" disabled={disabled} onClick={onStart}>
					新しく作り直す
				</button>
				<button type="button" class="btn btn2" onClick={() => setAsking(false)}>
					やめる
				</button>
			</div>
		</div>
	);
}

interface NoneProps {
	status: "loading" | "none" | "error";
	program: Program | undefined;
	ready: boolean;
	offer: DraftOffer;
	/** 今回の受付が終わった */
	closed: boolean;
	onStart: () => void;
	children: ComponentChildren;
}

/** まだ下書きが無いとき */
function None({ status, program, ready, offer, closed, onStart, children }: NoneProps) {
	const title = <h2 class="dr-none-h">{program || status !== "none" ? "応募書類の下書き" : "制度が見つかりません"}</h2>;
	if (status === "loading") return title;
	if (status === "error") {
		return (
			<section class="dr-none">
				{title}
				<p>見本を読み込めませんでした。ページを再読み込みしてください。</p>
			</section>
		);
	}
	if (!program) {
		return (
			<section class="dr-none">
				{title}
				<p>
					「<a href="/search">制度を探す</a>」の一覧から選び直してください。
				</p>
			</section>
		);
	}
	if (!offer.create) {
		return (
			<section class="dr-none">
				{title}
				{children}
				<p>{offer.note}</p>
				<a class="btn" href="/profile">
					団体の情報を修正
				</a>
			</section>
		);
	}
	return (
		<section class="dr-none">
			{title}
			{children}
			{ready ? (
				<>
					<p>
						団体の情報をもとに、「{program.name}」に応募する書類の下書きをAIが作ります。{TAKES}。
						<br />
						団体の情報だけでは書けない数字や名前は、下書きの中に黄色で示します。
					</p>
					<button type="button" class="btn dr-again" onClick={onStart}>
						{closed ? offer.label : "下書きを作る"}
					</button>
				</>
			) : (
				<>
					<p>「団体の情報」に、事業の内容か、助成金を使いたい費用を入力すると、「{program.name}」に応募する書類の下書きを作れます。</p>
					<a class="btn" href="/profile">
						団体の情報を入力
					</a>
				</>
			)}
		</section>
	);
}
