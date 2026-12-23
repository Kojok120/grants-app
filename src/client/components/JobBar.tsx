// 上の帯の中の知らせ。ほかの画面を見ているあいだの、AI の処理の進み具合と、終わったことを出す。
// 1 件ならそのまま、2 件以上なら件数を出し、押すと一覧を開く。何を出すかは notices.ts
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { findProgram } from "../data.ts";
import { acceptHp, hpJob, useJobStatuses } from "../jobs.ts";
import { newDrafts, noticesFor, noticeSummary, type JobStatus, type Notice } from "../notices.ts";
import { href, type Route } from "../router.ts";
import { useSampleTrial } from "../store.ts";
import { HpAsk } from "./HpAsk.tsx";
import { Kintaro } from "./Kintaro.tsx";
import { useKintaro } from "./useKintaro.ts";
import { Announce, Check, Elapsed, Spinner } from "./Wait.tsx";
import "./JobBar.css";

const POP_ID = "job-pop";

/** 前からある、できた下書きの知らせ。画面を移って帯が作り直されても残るよう、部品の外に置く (知らせのキャラクターを二度走らせない) */
let knownDrafts: ReadonlySet<string> = new Set();

/** 「下書きができました」が、新しく届いて 1 件だけで出ているか。真のあいだ、キャラクターが走ってきて知らせに入る */
function useArrival(jobs: readonly JobStatus[], one: Notice | undefined): boolean {
	const [key, setKey] = useState<string | null>(null);
	const shown = one && isNewDraft(one) ? one : null;
	useLayoutEffect(() => {
		const { fresh, next } = newDrafts(jobs, knownDrafts);
		knownDrafts = next;
		if (shown && fresh.some((j) => j.programId === shown.programId && j.sample === shown.sample)) setKey(shown.key);
		// 知らせが消えるか、ほかの知らせとまとまったら終わり。また 1 件に戻っても走らない
		else if (key !== null && key !== shown?.key) setKey(null);
	});
	return shown !== null && key === shown.key;
}

export function JobBar({ route }: { route: Route }) {
	const jobs = useJobStatuses();
	const list = noticesFor(jobs, route, useSampleTrial() !== null);
	const [open, setOpen] = useState(false);
	const box = useRef<HTMLDivElement>(null);
	const opener = useRef<HTMLButtonElement>(null);
	const one = list.length === 1 ? list[0] : undefined;
	const arrived = useArrival(jobs, one);
	const kt = useKintaro("notice", { on: arrived, startsAway: true });
	// 開くものが無くなったら (知らせを見た・置き換えた) 閉じておく。次の知らせで勝手に開かないように
	const canOpen = list.length > 1 || one?.asks === true;
	const shown = open && canOpen;
	useEffect(() => {
		if (!canOpen) setOpen(false);
	}, [canOpen]);
	useEffect(() => {
		if (!shown) return;
		const outside = (e: Event) => {
			if (e.target instanceof Node && !box.current?.contains(e.target)) setOpen(false);
		};
		const esc = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			setOpen(false);
			opener.current?.focus();
		};
		addEventListener("pointerdown", outside);
		addEventListener("keydown", esc);
		return () => {
			removeEventListener("pointerdown", outside);
			removeEventListener("keydown", esc);
		};
	}, [shown]);
	const toggle = { ref: opener, "aria-expanded": shown, "aria-controls": POP_ID, onClick: () => setOpen(!shown) };
	// 進んでいる途中は読み上げず、終わったとき・失敗したときだけ読み上げる
	const said = list
		.filter((x) => x.state !== "running")
		.map((x) => x.text)
		.join("。");
	return (
		<>
			<Announce text={said} />
			{list.length > 0 && (
				<div class={`jobs${one && one.state !== "running" ? " is-end" : ""}${kt.moving ? " is-new" : ""}`} ref={box}>
					{one ? (
						<>
							{isNewDraft(one) ? <Kintaro pose="done" class="jobs-kt" away={kt.away} /> : <Mark n={one} />}
							{one.state === "running" ? (
								<>
									<a href={href(one.to)}>{one.text}</a>
									<span class="jobs-t">
										（経過 <Elapsed startedAt={one.startedAt} />）
									</span>
								</>
							) : (
								<>
									<span class="b jobs-x">{one.text}</span>
									{one.held ? (
										<button type="button" class="btn jobs-go" {...(canOpen ? toggle : { onClick: acceptHp })}>
											{one.action}
										</button>
									) : (
										<a class="btn jobs-go" href={href(one.to)}>
											{one.action}
										</a>
									)}
								</>
							)}
						</>
					) : (
						<>
							{list.some((x) => x.state === "running") ? <Spinner /> : <Check />}
							<button type="button" class="jobs-more" {...toggle}>
								{noticeSummary(list)}
							</button>
						</>
					)}
					{shown && (
						<div class="jobs-pop" id={POP_ID}>
							<ul>
								{list.map((n) => (
									<Row key={n.key} n={n} onGo={() => setOpen(false)} />
								))}
							</ul>
						</div>
					)}
				</div>
			)}
			{kt.moving && <div class="kt-layer" ref={kt.layer} aria-hidden="true" />}
		</>
	);
}

/** 下書きができた知らせ。1 件だけのときは、印の代わりにキャラクターを出す */
const isNewDraft = (n: Notice): boolean => n.kind === "draft" && n.state === "done";

const Mark = ({ n }: { n: Notice }) => (n.state === "running" ? <Spinner /> : n.state === "done" ? <Check /> : null);

/** 一覧の 1 件 */
function Row({ n, onGo }: { n: Notice; onGo: () => void }) {
	const program = n.programId === null ? undefined : findProgram(n.programId);
	return (
		<li>
			<span class="jobs-ic">
				<Mark n={n} />
			</span>
			<span class={n.state === "running" ? undefined : "b"}>{n.text}</span>
			{!n.held && (
				<a href={href(n.to)} onClick={onGo}>
					{n.action}
				</a>
			)}
			{n.held && !n.asks && (
				<button type="button" class="jobs-more" onClick={acceptHp}>
					{n.action}
				</button>
			)}
			{program && <span class="sub jobs-sub">{program.name}</span>}
			{n.asks && <HpAsk onKeep={hpJob.drop} />}
		</li>
	);
}
