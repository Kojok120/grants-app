// 利用者が入力した団体の情報。ブラウザの中 (localStorage) にだけ置き、サーバーには保存しない。
// 自分の団体と見本の団体は別の場所に置く。見本を試しているあいだは見本を返し、自分の団体の情報には触らない。
// 見本に切り替える・戻す・ホームページの読み取りで入れ替えるのは src/client/org.ts
// 形 (ProfileSchema) は画面とスクリプトの両方が使うので src/shared/profile.ts に置く
import { z } from "zod";
import type { Answers } from "../shared/gate.ts";
import { EMPTY_PROFILE, ProfileSchema, type Profile } from "../shared/profile.ts";
import { slot, useSlot } from "./slot.ts";

export { EMPTY_PROFILE, ProfileSchema, type Profile };

/** 自分の団体の情報 (source は manual か hp) */
export const ownProfileSlot = slot<Profile>(
	"grants-app:profile:v1",
	ProfileSchema.refine((p) => p.source !== "sample"),
);

const SampleTrialSchema = z.object({ createdAt: z.string(), profile: ProfileSchema }).strict();
/** 見本を試しているあいだだけある。createdAt は見本を作った日 (sample.json の createdAt) */
export type SampleTrial = z.infer<typeof SampleTrialSchema>;
export const sampleTrialSlot = slot<SampleTrial>("grants-app:sample:v1", SampleTrialSchema);

/** 今の団体の情報。見本を試しているあいだは見本の団体 */
export function getProfile(): Profile {
	return sampleTrialSlot.get()?.profile ?? ownProfileSlot.get() ?? EMPTY_PROFILE;
}

/**
 * 今の団体の情報を書き換える (団体の情報の画面の入力)。
 * 見本を試しているあいだは見本の側だけが変わり (source は sample のまま)、自分の団体の情報は変わらない
 */
export function setProfile(next: Profile): void {
	const trial = sampleTrialSlot.get();
	if (trial) sampleTrialSlot.set({ ...trial, profile: { ...next, source: "sample" } });
	// 見本をやめた後に遅れて届いた見本の書き換えは捨てる (自分の団体の情報に見本を混ぜない)
	else if (next.source !== "sample") ownProfileSlot.set(next);
}

/** 今の団体の情報の一部を書き換える。入力のたびに呼ぶので、描いたときの値でなく今の値に重ねる */
export function patchProfile(patch: Partial<Profile>): void {
	setProfile({ ...getProfile(), ...patch });
}

export function updateAnswers(patch: Partial<Answers>): void {
	const p = getProfile();
	setProfile({ ...p, answers: { ...p.answers, ...patch } });
}

/** 今の団体の情報。見本を試しているあいだは見本の団体 */
export function useProfile(): Profile {
	const trial = useSlot(sampleTrialSlot);
	const own = useSlot(ownProfileSlot);
	return trial?.profile ?? own ?? EMPTY_PROFILE;
}

/** 見本を試しているあいだだけ値がある */
export const useSampleTrial = (): SampleTrial | null => useSlot(sampleTrialSlot);
