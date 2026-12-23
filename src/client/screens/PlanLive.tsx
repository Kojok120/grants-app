// おすすめの制度を選んでいるあいだの画面。左に段階、右に条件で絞った結果 (確定) と、AI が選んだ制度 (確認前)。
// 届いた行の中身だけから描くので、答え直しで空に戻れば表示も戻る。最後の結果が届くと Plan.tsx が結果の画面に置き換える
import type { RankPreview } from "../../shared/api.ts";
import type { CandidateFilter } from "../../shared/catalog.ts";
import type { ProgressWith } from "../api.ts";
import { Kintaro } from "../components/Kintaro.tsx";
import { useKintaro } from "../components/useKintaro.ts";
import { Skeleton, WaitPanel } from "../components/Wait.tsx";
import { findProgram } from "../data.ts";
import { filterText, picksDone, rankWaitView } from "../rankWait.ts";

interface PlanWaitProps {
	startedAt: number;
	progress: ProgressWith<RankPreview> | null;
	takes: string;
	onCancel: () => void;
}

export function PlanWait({ startedAt, progress, takes, onCancel }: PlanWaitProps) {
	const kt = useKintaro("plan");
	const filter = progress?.content?.filter;
	const picks = (progress?.content?.provisional.picks ?? []).flatMap((p) => {
		const program = findProgram(p.id);
		return program ? [{ id: p.id, name: program.name, reason: p.reasons[0] }] : [];
	});
	return (
		<>
			<div class="pl-now" data-kt="head">
				{!kt.moving && <Kintaro pose="search" class="pl-kt" />}
				<h1 class="pl-h1" tabIndex={-1}>
					おすすめの制度を選んでいます
				</h1>
			</div>
			<div class="pl-wait">
				<WaitPanel view={rankWaitView(progress)} startedAt={startedAt} takes={takes} closing="ほかの画面を見ていても、制度選びは続きます。このタブを閉じるか、ページを再読み込みすると、制度選びは中止されます。" onCancel={onCancel} />
				<section class="pl-live" aria-label="途中の結果">
					<h2 class="pl-grp" data-kt="heading">条件で絞った結果</h2>
					{filter ? <FilterNote filter={filter} /> : <Skeleton widths={[90, 60]} />}
					<h2 class="pl-grp" data-kt="heading">AIが選んでいる途中の制度と理由</h2>
					<p class="sub pl-lead">選び終えたら、内容に誤りがないかを自動で確かめてから、結果を表示します。</p>
					<ol class="pl-picks">
						{picks.map((p, i) => (
							<li key={p.id} class="wait-new" data-kt="row">
								<span class="pl-no">{i + 1}</span>
								<span class="pl-nm">{p.name}</span>
								{p.reason && <span class="pl-rs">{p.reason}</span>}
							</li>
						))}
						{!picksDone(progress) && (
							<li key="next" aria-hidden="true" data-kt="next">
								<span class="pl-no">{picks.length + 1}</span>
								<span>
									<Skeleton widths={[60, 90]} />
								</span>
							</li>
						)}
					</ol>
				</section>
			</div>
			<div class="kt-layer" ref={kt.layer} aria-hidden="true" />
		</>
	);
}

/** 条件で絞った結果 (サーバーの判定で決まったもの) */
export function FilterNote({ filter }: { filter: CandidateFilter }) {
	const t = filterText(filter);
	return (
		<div class="pl-why">
			<p>{t.main}</p>
			{t.detail && <p class="sub">{t.detail}</p>}
		</div>
	);
}
