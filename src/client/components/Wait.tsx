// AI を待つあいだの表示の共通部品。read-hp・おすすめ・下書きで使う。
// - 段階の一覧がある画面 (入口・おすすめ): <WaitPanel view={waitView(…)} startedAt={…} takes="…" closing="…" onCancel={…} />。暗い地の上では dark
// - 段階の一覧が無い画面 (下書き): Spinner・Bar・Elapsed・Announce・Skeleton を個別に使う
// 進み具合は届いたものだけで動かす。時間で動くのは Elapsed (経過の時間) と飾りの動きだけ
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { elapsedText, type StepState, type WaitView } from "../wait.ts";
import "./Wait.css";

export function Check() {
	return (
		<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
			<path d="M4 12.5 9.5 18 20 6.5" />
		</svg>
	);
}

export const Spinner = () => <span class="wait-spin" aria-hidden="true" />;

const MARKS: Record<StepState, { label: string; mark: () => ComponentChildren }> = {
	done: { label: "済み", mark: () => <Check /> },
	now: { label: "処理中", mark: () => <Spinner /> },
	todo: { label: "これから", mark: () => <span class="wait-dot" /> },
};

/** 段階の印 (済み・処理中・これから) */
export function StepMark({ state }: { state: StepState }) {
	const m = MARKS[state];
	return (
		<span class="wait-ic" role="img" aria-label={m.label}>
			{m.mark()}
		</span>
	);
}

/** 段階の一覧 */
export function StepList({ steps }: { steps: WaitView["steps"] }) {
	return (
		<ol class="wait-steps">
			{steps.map((s) => (
				<li key={s.key} class={`is-${s.state}`}>
					<StepMark state={s.state} />
					<span>{s.label}</span>
					<span class="wait-cnt">{s.count}</span>
				</li>
			))}
		</ol>
	);
}

/** 進み具合の棒 (ratio は 0〜1)。段階の一覧と同じことを示す飾りなので、読み上げない */
export const Bar = ({ ratio }: { ratio: number }) => (
	<div class="wait-bar" aria-hidden="true" data-kt="bar">
		<i style={{ width: `${Math.round(ratio * 100)}%` }} />
	</div>
);

/** 始めてからの時間 (例: 0:24)。startedAt は CallState の startedAt */
export function Elapsed({ startedAt }: { startedAt: number }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, []);
	return <span class="wait-time">{elapsedText(now - startedAt)}</span>;
}

/** 画面には見えない読み上げの文。段階が変わったときだけ text が変わるようにする (届いた中身や経過を入れない) */
export const Announce = ({ text }: { text: string }) => (
	<p class="wait-sr" role="status">
		{text}
	</p>
);

/** まだ届いていない所の薄い線。widths は 1 本ごとの幅 (%) */
export const Skeleton = ({ widths }: { widths: readonly number[] }) => (
	<>
		{widths.map((w, i) => (
			<span key={i} class="wait-sk" aria-hidden="true" style={{ width: `${w}%` }} />
		))}
	</>
);

export interface WaitPanelProps {
	view: WaitView;
	startedAt: number;
	/** かかる時間の目安 (例: 20秒〜1分ほどかかります)。後ろに経過の時間と「。」が付く */
	takes: string;
	/** 画面を閉じるとどうなるか */
	closing: string;
	onCancel: () => void;
	/** 青黒の地の上で使う */
	dark?: boolean;
	/** 段階の一覧の上に出すもの (読んでいるホームページの名前など) */
	children?: ComponentChildren;
}

/** 段階の一覧・棒・経過の時間・中止のひとまとまり */
export function WaitPanel({ view, startedAt, takes, closing, onCancel, dark = false, children }: WaitPanelProps) {
	return (
		<div class={dark ? "wait is-dark" : "wait"}>
			<Announce text={view.announce} />
			{children}
			<StepList steps={view.steps} />
			<Bar ratio={view.ratio} />
			<p class="wait-note">
				{takes}
				<span class="wait-time">
					（経過 <Elapsed startedAt={startedAt} />
					）。
				</span>
				<br />
				{closing}
			</p>
			<div class="wait-stop">
				<button type="button" class="btn btn2" onClick={onCancel}>
					中止する
				</button>
			</div>
		</div>
	);
}
