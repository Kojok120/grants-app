// ホームページの読み取り (read-hp) の結果をブラウザの中 (localStorage) にだけ置く。
// 団体の情報 (Profile) に入らないもの (出典の引用・市区町村・注記・事業と実績・読んだページ) を、団体の情報の画面が使う。
// 置くのは最後の 1 つだけ。置くのは src/client/org.ts の adoptHp
import { useEffect, useState } from "preact/hooks";
import type { ReadHpResponse } from "../shared/api.ts";
import type { Profile } from "../shared/profile.ts";
import { StoredHpSchema, type StoredHp } from "../shared/results.ts";
import { loadSample } from "./loadSample.ts";
import { slot, useSlot } from "./slot.ts";

export const hpSlot = slot<StoredHp>("grants-app:hp:v1", StoredHpSchema);

export type HpState =
	| { status: "loading" }
	/** 読み取っていない (手で入力した団体) */
	| { status: "none" }
	/** 見本のデータを読み込めなかった */
	| { status: "error" }
	/** url: 読み取ったホームページ */
	| { status: "ready"; url: string; readHp: ReadHpResponse; sample: boolean };

/**
 * 今の団体の read-hp の結果。使い方: const hp = useHpResult(useProfile())。
 * 見本の団体なら sample.json の結果。source が hp の団体だけに返すので、読み取った情報を手で直しても source は hp のままにする
 */
export function useHpResult(profile: Pick<Profile, "source">): HpState {
	const stored = useSlot(hpSlot);
	const [sample, setSample] = useState<HpState>({ status: "loading" });
	const isSample = profile.source === "sample";
	useEffect(() => {
		if (!isSample) return;
		let live = true;
		loadSample().then(
			(s) => live && setSample({ status: "ready", url: s.url, readHp: s.readHp, sample: true }),
			() => live && setSample({ status: "error" }),
		);
		return () => {
			live = false;
		};
	}, [isSample]);
	if (isSample) return sample;
	if (stored === null || profile.source !== "hp") return { status: "none" };
	return { status: "ready", url: stored.url, readHp: stored.readHp, sample: false };
}
