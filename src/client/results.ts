// AI の結果 (rank) をブラウザの中 (localStorage) にだけ置く。サーバーには保存しない。
// 置くのは最後の 1 つだけ。出したときの入力 (rankInputKey) も置き、団体の情報が変われば古い (stale) と分かる。
// 見本の団体 (Profile の source が sample) のときは、置いたものでなく src/data/sample.json の rank を使う
// (見本の団体の情報を変えて選び直した結果は別の場所に置き、自分の団体の結果には触らない)
import { useEffect, useState } from "preact/hooks";
import type { RankResponse } from "../shared/api.ts";
import type { Profile } from "../shared/profile.ts";
import { isStale, rankInputKey, StoredRankSchema, type StoredRank } from "../shared/results.ts";
import { loadSample } from "./loadSample.ts";
import { slot, useSlot } from "./slot.ts";

export const ownRankSlot = slot<StoredRank>("grants-app:rank:v1", StoredRankSchema);
export const sampleRankSlot = slot<StoredRank>("grants-app:sample-rank:v1", StoredRankSchema);

/** rank の結果を、出したときの団体の情報と一緒に置く (同じ団体の前の結果は消える。見本の結果は自分の団体の結果を消さない) */
export function saveRank(profile: Profile, rank: RankResponse): void {
	(profile.source === "sample" ? sampleRankSlot : ownRankSlot).set({ input: rankInputKey(profile), savedAt: new Date().toISOString(), rank });
}

/** 自分の団体の結果を消す */
export function clearRank(): void {
	ownRankSlot.set(null);
}

/** 自分の団体の結果 */
export function getStoredRank(): StoredRank | null {
	return ownRankSlot.get();
}

type Shown = Pick<StoredRank, "input" | "rank">;

/** 見本の団体の rank (sample.json を後から読む) */
export function loadSampleRank(): Promise<Shown> {
	return loadSample().then((s) => ({ rank: s.rank, input: rankInputKey(s.profile) }));
}

export type RankState =
	| { status: "loading" }
	/** まだ結果が無い */
	| { status: "none" }
	/** 見本のデータを読み込めなかった */
	| { status: "error" }
	/** stale: 結果を出したあとに団体の情報が変わった。sample: 見本の団体の結果 */
	| { status: "ready"; rank: RankResponse; stale: boolean; sample: boolean };

/** 今の団体の rank の結果。見本の団体なら sample.json の結果 */
export function useRank(profile: Profile): RankState {
	const own = useSlot(ownRankSlot);
	const redone = useSlot(sampleRankSlot);
	const [fromSample, setFromSample] = useState<Shown | "error" | null>(null);
	const isSample = profile.source === "sample";
	useEffect(() => {
		if (!isSample) return;
		let live = true;
		loadSampleRank().then(
			(s) => live && setFromSample(s),
			() => live && setFromSample("error"),
		);
		return () => {
			live = false;
		};
	}, [isSample]);
	if (isSample) {
		const shown = redone ?? fromSample;
		if (shown === null) return { status: "loading" };
		if (shown === "error") return { status: "error" };
		return { status: "ready", rank: shown.rank, stale: isStale(shown, profile), sample: true };
	}
	if (own === null) return { status: "none" };
	return { status: "ready", rank: own.rank, stale: isStale(own, profile), sample: false };
}
