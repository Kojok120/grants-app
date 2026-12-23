// 見本の帯。見本を試しているあいだ、入口以外の全画面の上に出す (app.tsx に 1 か所だけ置く)
import { useEffect } from "preact/hooks";
import { formatDay } from "../../shared/catalog.ts";
import { useSampleDraftRedone } from "../drafts.ts";
import { loadSample } from "../loadSample.ts";
import { enterSample, leaveSample } from "../org.ts";
import { ownRankSlot, sampleRankSlot } from "../results.ts";
import { href } from "../router.ts";
import { sampleExitTo } from "../sampleExit.ts";
import { useSlot } from "../slot.ts";
import { ownProfileSlot, sampleTrialSlot, useSampleTrial } from "../store.ts";
import "./SampleBand.css";

export function SampleBand() {
	const trial = useSampleTrial();
	const createdAt = trial?.createdAt;
	// 見本の情報を変えて選び直したら、おすすめは今日のもので、作った日のものは下書きだけになる。
	// 下書きも作った・直したら、作った日のものは、最初から入っている下書きだけになる
	const redone = useSlot(sampleRankSlot) !== null;
	const newDraft = useSampleDraftRedone(createdAt);
	const dated = newDraft ? `${redone ? "" : "AIが選んだ制度と、"}最初から入っている下書き` : redone ? "下書き" : "AIが選んだ制度と下書き";
	const exit = sampleExitTo({ profile: useSlot(ownProfileSlot) !== null, rank: useSlot(ownRankSlot) !== null });
	// 事業を持たないのは、事業を団体の情報に入れる前の形で置いた見本
	const outdated = trial?.profile.works.length === 0;
	// 前に見本を試したあとで見本が作り直されていたら、新しい見本で始め直す (帯の日付と AI の結果をそろえる)
	useEffect(() => {
		if (createdAt === undefined) return;
		let live = true;
		loadSample().then(
			(s) => {
				// 描き直すまでの間に見本をやめた・保存した情報を消したときは、見本に戻さない
				if (live && sampleTrialSlot.get() !== null && (s.createdAt !== createdAt || outdated)) enterSample(s);
			},
			() => undefined,
		);
		return () => {
			live = false;
		};
	}, [createdAt, outdated]);
	if (trial === null) return null;
	return (
		<div class="band" role="note">
			<span>
				架空の見本の団体「{trial.profile.orgName}」で試しています。{dated}は、{formatDay(trial.createdAt)}の時点のものです。
			</span>
			<a href={href(exit)} onClick={leaveSample}>
				自分の団体で試す
			</a>
		</div>
	);
}
