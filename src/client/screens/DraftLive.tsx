// 下書きを作っているあいだの画面。目次に印を付け、書き終えた節から本文を出す (どれも確認前)。
// 届いた行の中身だけから描くので、答え直しで空に戻れば表示も戻る。最後の結果が届くと Draft.tsx が書類に置き換える
import type { ComponentChildren } from "preact";
import type { DraftPreview } from "../../shared/api.ts";
import type { ProgressWith } from "../api.ts";
import { Kintaro } from "../components/Kintaro.tsx";
import { Announce, Check, Elapsed, Skeleton, Spinner } from "../components/Wait.tsx";
import { draftWaitView } from "../draftWait.ts";
import type { StepState } from "../wait.ts";
import { DocText } from "./DraftPaper.tsx";

const MARK_LABEL: Record<StepState, string> = { done: "書き終えました", now: "作成中", todo: "これから" };

interface WaitProps {
	startedAt: number;
	progress: ProgressWith<DraftPreview> | null;
	takes: string;
	onCancel: () => void;
	/** 右の欄 */
	aside: ComponentChildren;
}

export function DraftWait({ startedAt, progress, takes, onCancel, aside }: WaitProps) {
	const v = draftWaitView(progress);
	return (
		<>
			<nav class="dr-toc" aria-label="目次">
				<div class="dr-toc-h">
					<span class="b">目次</span>
				</div>
				<div class="dr-toc-list">
					{v.sections.map((s, i) => (
						<div key={s.key} class={`dr-trow is-${s.state}`}>
							<span>{i + 1}</span>
							<span>{s.heading}</span>
							<span class="wait-ic" role="img" aria-label={MARK_LABEL[s.state]}>
								{s.state === "done" && <Check />}
								{s.state === "now" && <Spinner />}
							</span>
						</div>
					))}
				</div>
			</nav>
			<main class="desk dr-desk">
				<article class="dr-paper" tabIndex={-1} aria-label="応募書類の下書き（作成中）">
					<Announce text={v.announce} />
					<div class="dr-now">
						<Kintaro pose="write" class="dr-kt" />
						<div class="dr-status">
							<Spinner />
							<strong>{v.now}</strong>
							<button type="button" class="btn btn2 dr-small" onClick={onCancel}>
								中止する
							</button>
							<span class="dr-status-2">
								{v.count && `${v.count}　`}経過 <Elapsed startedAt={startedAt} />
							</span>
						</div>
					</div>
					<p class="sub dr-note">
						書き終えた項目から表示します。{takes}。ほかの画面を見ていても、作成は続きます。このタブを閉じるか、ページを再読み込みすると、作成は中止されます。団体の情報だけでは書けない数字や名前は、下書きの中に黄色で示します。
					</p>
					<p class="sub dr-note">
						<strong>表示しているのは、確認前の文です。</strong>すべて書き終えると、数字・名前・出典を自動で確かめて、完成した下書きに切り替わります。
					</p>
					<section class="dr-head">
						<div>
							<div class="dr-lab">応募内容のタイトル（確認前）</div>
							{v.title === null ? (
								<Skeleton widths={[70]} />
							) : (
								<p class="dr-h wait-new">
									<DocText text={v.title} />
								</p>
							)}
						</div>
						<div>
							<div class="dr-lab">応募内容のサマリー（確認前）</div>
							{v.summary === null ? (
								<Skeleton widths={[96, 90, 50]} />
							) : (
								<p class="dr-doc wait-new">
									<DocText text={v.summary} />
								</p>
							)}
						</div>
					</section>
					{v.sections.map(
						(s, i) =>
							s.state !== "todo" && (
								<section key={s.key} class="dr-sec">
									<h2 class="dr-h">
										{i + 1}　{s.heading}
									</h2>
									{s.section ? (
										s.section.paragraphs.map((p, j) => (
											<p key={j} class="dr-doc wait-new">
												<DocText text={p.text} />
											</p>
										))
									) : (
										<div>
											<Skeleton widths={[96, 88, 92, 40]} />
										</div>
									)}
								</section>
							),
					)}
				</article>
			</main>
			{aside}
		</>
	);
}
