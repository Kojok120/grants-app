// 応募書類の下書きと修正のやりとりを、制度ごとに 1 つブラウザの中 (localStorage) に置く。サーバーには保存しない。形と計算は src/shared/draftDoc.ts。
// - 自分の下書きは制度ごとに別のキーに置く (1 つの制度の書き込みや読み損ないが、ほかの制度の下書きに及ばない)
// - 見本 (source が sample) で作った・直した下書きは別の 1 つのキーに置き、見本をやめると消える (src/client/org.ts)。無ければ sample.json の下書きを使う
// 「下書きを作る / 下書きを見る」は useHasDraft だけで決める
import { useEffect, useMemo, useState } from "preact/hooks";
import { z } from "zod";
import { jstToday } from "../shared/catalog.ts";
import { applyRevision, storeDraft, StoredDraftSchema, type StoredDraft } from "../shared/draftDoc.ts";
import type { Profile } from "../shared/profile.ts";
import { draftInputKey } from "../shared/results.ts";
import type { Sample } from "../shared/sample.ts";
import { loadSample } from "./loadSample.ts";
import { slot, useSlot, type Slot } from "./slot.ts";
import { sampleTrialSlot } from "./store.ts";

const ownKey = (programId: string): string => `grants-app:draft:v1:${programId}`;
const own = new Map<string, Slot<StoredDraft>>();
const watchers = new Set<() => void>();
/** 自分の下書きのどれかができた・変わった・消えたら呼ばれる。返り値で解除 */
export function watchOwnDrafts(f: () => void): () => void {
	watchers.add(f);
	return () => void watchers.delete(f);
}

/** 自分の団体の、その制度の下書き */
export function ownDraftSlot(programId: string): Slot<StoredDraft> {
	const key = ownKey(programId);
	let s = own.get(key);
	if (!s) {
		s = slot<StoredDraft>(key, StoredDraftSchema);
		own.set(key, s);
		s.subscribe(() => {
			for (const f of [...watchers]) f();
		});
	}
	return s;
}

/** 見本で新しく作った・直した下書き (制度の id ごと) */
export const sampleDraftsSlot = slot<Record<string, StoredDraft>>("grants-app:sample-drafts:v1", z.record(z.string(), StoredDraftSchema));

// 別のタブで作った下書きを、このタブが古い内容で上書きしたり、もう一度作ったりしないように読み直す
globalThis.addEventListener?.("storage", (e: StorageEvent) => {
	// 保存できていない下書きは、このタブにしか無いので読み直さない
	for (const [key, s] of own) if ((e.key === null || e.key === key) && s.saved()) s.reload();
});

/** 下書きを置く。profile は作り始めた (修正を頼んだ) ときの団体の情報 */
export function saveDraft(profile: Pick<Profile, "source">, next: StoredDraft): void {
	if (profile.source !== "sample") ownDraftSlot(next.programId).set(next);
	// 見本をやめた後に遅れて届いた見本の下書きは捨てる
	else if (sampleTrialSlot.get() !== null) sampleDraftsSlot.set({ ...sampleDraftsSlot.get(), [next.programId]: next });
}

/** 見本の、はじめからある下書き。1 件目は修正を 1 往復した後の状態 */
export function sampleDraft(s: Pick<Sample, "createdAt" | "profile" | "drafts" | "revision">, programId: string): StoredDraft | null {
	const made = s.drafts.find((d) => d.draft.programId === programId);
	if (!made) return null;
	const first = storeDraft(made.draft, draftInputKey(s.profile), s.createdAt);
	const { instruction, response } = s.revision;
	return response.draft.programId === programId ? applyRevision(first, instruction, response, s.createdAt) : first;
}

type FromSample = Sample | "error" | null;
/** 見本のデータ (見本を試しているときだけ読む)。null は読み込み中 */
function useSample(on: boolean): FromSample {
	const [s, set] = useState<FromSample>(null);
	useEffect(() => {
		if (!on) return;
		let live = true;
		loadSample().then(
			(x) => live && set(x),
			() => live && set("error"),
		);
		return () => {
			live = false;
		};
	}, [on]);
	return s;
}

export type DraftState =
	| { status: "loading" }
	/** まだ下書きが無い */
	| { status: "none" }
	/** 見本のデータを読み込めなかった */
	| { status: "error" }
	/** stale: 作ったあとに団体の情報が変わった。saved: ブラウザに保存できている */
	| { status: "ready"; draft: StoredDraft; stale: boolean; saved: boolean };

/** 今の団体の、その制度の下書き */
export function useDraft(profile: Profile, programId: string): DraftState {
	const isSample = profile.source === "sample";
	const ownSlot = ownDraftSlot(programId);
	const mine = useSlot(ownSlot);
	const redone = useSlot(sampleDraftsSlot)?.[programId] ?? null;
	const sample = useSample(isSample);
	// 見本のデータから作る形は、読み込んだとき 1 回だけ計算する
	const base = useMemo(() => (sample === null || sample === "error" ? null : sampleDraft(sample, programId)), [sample, programId]);
	const ready = (draft: StoredDraft, saved: boolean): DraftState => ({ status: "ready", draft, stale: draft.input !== draftInputKey(profile), saved });
	if (!isSample) return mine === null ? { status: "none" } : ready(mine, ownSlot.saved());
	if (redone !== null) return ready(redone, sampleDraftsSlot.saved());
	if (sample === "error") return { status: "error" };
	if (sample === null) return { status: "loading" };
	return base === null ? { status: "none" } : ready(base, true);
}

/** その制度の下書きがあるか (ボタンを「下書きを作る」にするか「下書きを見る」にするか)。使い方: const hasDraft = useHasDraft(profile); hasDraft(programId) */
export function useHasDraft(profile: Pick<Profile, "source">): (programId: string) => boolean {
	const isSample = profile.source === "sample";
	const sample = useSample(isSample);
	const redone = useSlot(sampleDraftsSlot);
	// 裏で作っていた下書きや、別のタブの下書きができたら描き直す (別のタブの分は、上の storage の受け手が読み直す)
	const [, tick] = useState(0);
	useEffect(() => {
		const f = () => tick((n) => n + 1);
		// 最初の描画から購読までの間に変わった分
		f();
		const off = watchOwnDrafts(f);
		// まだ開いていない制度の下書きは、読み直しの知らせが来ない
		addEventListener("storage", f);
		return () => {
			off();
			removeEventListener("storage", f);
		};
	}, []);
	return (programId) => {
		if (!isSample) return ownDraftSlot(programId).get() !== null;
		return redone?.[programId] !== undefined || (sample !== null && sample !== "error" && sample.drafts.some((d) => d.draft.programId === programId));
	};
}

/** 見本を作った日より後に、AI が見本の下書きを作った・直したか (見本の帯の日付の文に使う) */
export function useSampleDraftRedone(createdAt: string | undefined): boolean {
	const redone = useSlot(sampleDraftsSlot);
	return Object.values(redone ?? {}).some((d) => jstToday(new Date(d.answeredAt)).iso !== createdAt);
}
