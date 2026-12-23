// 今の団体を入れ替える 3 つの操作。どれも、自分の団体の情報・rank の結果・下書き・read-hp の結果を消さずに切り替える
import type { ReadHpResponse } from "../shared/api.ts";
import { losesEdits, profileFromHp, replaceWithHp } from "../shared/profile.ts";
import type { Sample } from "../shared/sample.ts";
import { dropJobs } from "./call.ts";
import { hpSlot } from "./hpResult.ts";
import { sampleDraftsSlot } from "./drafts.ts";
import { joinHp, samplePrepSlot } from "./prep.ts";
import { sampleRankSlot } from "./results.ts";
import { ownProfileSlot, sampleTrialSlot } from "./store.ts";

/** 見本の団体で試す。使い方: enterSample(await loadSample())。自分の団体の情報・結果・下書きはそのまま残る */
export function enterSample(s: Pick<Sample, "createdAt" | "profile">): void {
	dropJobs({ sample: true });
	sampleRankSlot.set(null);
	sampleDraftsSlot.set(null);
	samplePrepSlot.set(null);
	sampleTrialSlot.set({ createdAt: s.createdAt, profile: { ...s.profile, source: "sample" } });
}

/** 見本をやめて自分の団体に戻る (見本を試していなければ何もしない) */
export function leaveSample(): void {
	if (sampleTrialSlot.get() === null) return;
	// 見本で動いている AI の処理も止める
	dropJobs({ sample: true });
	sampleRankSlot.set(null);
	sampleDraftsSlot.set(null);
	samplePrepSlot.set(null);
	sampleTrialSlot.set(null);
}

/** 読み取った内容を入れる (adoptHp) と、自分の団体の情報の手で直した所が失われるか */
export const hpLosesEdits = (readHp: ReadHpResponse, url: string): boolean => losesEdits(profileFromHp(readHp, url), ownProfileSlot.get(), hpSlot.get());

/** ホームページの読み取りが成功したときだけ呼ぶ。自分の団体の情報を読み取った内容に入れ替え、見本を試していればやめる。
 * 同じホームページの読み取り直しなら、ホームページからは分からない答え (費用の立て替え、読み取れなかった項目に手で入れた値、事業のチェック) を引き継ぐ */
export function adoptHp(readHp: ReadHpResponse, url: string): void {
	const prev = ownProfileSlot.get();
	const next = replaceWithHp(profileFromHp(readHp, url), prev, hpSlot.get());
	if (prev?.source === "manual") joinHp(next);
	hpSlot.set({ url, savedAt: new Date().toISOString(), readHp });
	ownProfileSlot.set(next);
	leaveSample();
}
