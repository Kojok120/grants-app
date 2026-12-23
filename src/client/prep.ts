// おすすめの画面の「応募までに準備すること」に書いた内容を、ブラウザの中 (localStorage) に、団体ごと・制度ごとに置く。形と計算は src/shared/prep.ts。
// - 自分の団体の分と見本の分は別のキーに置く。見本をやめると見本の分は消える (src/client/org.ts)
// - おすすめを選び直しても、別のホームページを読み取っても消さない。別の団体に替わると見えなくなり、戻すとまた出る
import type { StoredDraft } from "../shared/draftDoc.ts";
import { handOverPrep, isDraftOf, prepOf, putPrep, setPrepText, StoredPrepSchema, type PrepEntry, type StoredPrep } from "../shared/prep.ts";
import { orgKey, type Profile } from "../shared/profile.ts";
import { slot, useSlot } from "./slot.ts";
import { sampleTrialSlot } from "./store.ts";

const OWN_KEY = "grants-app:prep:v1";
const SAMPLE_KEY = "grants-app:sample-prep:v1";
export const ownPrepSlot = slot<StoredPrep>(OWN_KEY, StoredPrepSchema);
export const samplePrepSlot = slot<StoredPrep>(SAMPLE_KEY, StoredPrepSchema);

type Who = Pick<Profile, "source" | "hpUrl">;
const slotOf = (p: Pick<Who, "source">) => (p.source === "sample" ? samplePrepSlot : ownPrepSlot);
const NONE: PrepEntry[] = [];

export const getPrep = (p: Who, programId: string): PrepEntry[] => prepOf(slotOf(p).get(), orgKey(p), programId) ?? NONE;

/** 1 項目を書き換える (入力のたびに呼ぶ) */
export function savePrep(p: Who, programId: string, item: string, text: string): void {
	// 見本をやめた後に遅れて届いた見本の入力は捨てる
	if (p.source === "sample" && sampleTrialSlot.get() === null) return;
	const s = slotOf(p);
	s.set(putPrep(s.get(), orgKey(p), programId, setPrepText(getPrep(p, programId), item, text)));
}

/** その制度に書いた内容。saved はブラウザに保存できているか */
export function usePrep(p: Who, programId: string): { entries: PrepEntry[]; saved: boolean } {
	const s = slotOf(p);
	return { entries: prepOf(useSlot(s), orgKey(p), programId) ?? NONE, saved: s.saved() };
}

/** 手入力の団体がホームページを読み取った。同じ団体とみなして、書いた内容を引き継ぐ (org.ts の adoptHp) */
export const joinHp = (next: Who): void => ownPrepSlot.set(handOverPrep(ownPrepSlot.get(), orgKey(next)));

/** その下書きが今の団体のもので、書いた内容を反映してよいか */
export const isMyDraft = (p: Who & Pick<Profile, "orgName">, draft: Pick<StoredDraft, "org" | "input">): boolean => isDraftOf(draft, p, slotOf(p).get());

// 別のタブで書いた内容を、このタブの古い内容で上書きしないように読み直す (保存できていない内容は、このタブにしか無いので読み直さない)
globalThis.addEventListener?.("storage", (e: StorageEvent) => {
	const slots = [
		[OWN_KEY, ownPrepSlot],
		[SAMPLE_KEY, samplePrepSlot],
	] as const;
	for (const [key, s] of slots) if ((e.key === null || e.key === key) && s.saved()) s.reload();
});
