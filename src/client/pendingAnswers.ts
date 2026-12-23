// おすすめの画面で選んだ、判定に使う項目の答えを、欄を閉じるまで預かる。
// 選んだ瞬間に団体の情報へ入れると判定が変わり、操作中の欄が消える。「閉じる」・ほかの画面へ移る・AI を呼ぶ前に commitAnswers で入れる
import { useEffect, useState } from "preact/hooks";
import type { AnswerKey, Answers } from "../shared/gate.ts";
import { orgKey, type Profile } from "../shared/profile.ts";
import { EMPTY_PROFILE, getProfile, updateAnswers } from "./store.ts";

/** どの団体に答えたか。預かっているあいだに見本をやめた・団体が入れ替わった・情報を消したときに、別の団体へ入れない */
const orgOf = (p: Profile): string => (p === EMPTY_PROFILE ? "" : orgKey(p));

let held: { org: string; answers: Partial<Answers> } | null = null;
const listeners = new Set<() => void>();
const set = (next: typeof held) => {
	held = next;
	for (const f of [...listeners]) f();
};

export function holdAnswers(patch: Partial<Answers>): void {
	const org = orgOf(getProfile());
	set({ org, answers: { ...(held?.org === org && held.answers), ...patch } });
}

/** 預かった答えを団体の情報に入れる。key を渡せばその項目だけ */
export function commitAnswers(key?: AnswerKey): void {
	if (held === null) return;
	const { org, answers } = held;
	const all = Object.keys(answers) as AnswerKey[];
	const keys = key === undefined ? all : all.filter((k) => k === key);
	const rest = Object.fromEntries(all.filter((k) => !keys.includes(k)).map((k) => [k, answers[k]]));
	const now = getProfile();
	const changed = keys.filter((k) => (answers[k] ?? null) !== (now.answers[k] ?? null));
	set(Object.keys(rest).length > 0 ? { org, answers: rest } : null);
	if (orgOf(now) === org && changed.length > 0) updateAnswers(Object.fromEntries(changed.map((k) => [k, answers[k]])));
}

/** 今の答えに、預かっている答えを重ねたもの (入力欄に出す) */
export function usePendingAnswers(answers: Answers): Answers {
	const [, tick] = useState(0);
	useEffect(() => {
		const f = () => tick((n) => n + 1);
		listeners.add(f);
		return () => void listeners.delete(f);
	}, []);
	return { ...answers, ...held?.answers };
}

/** 答えを預かる画面で使う。閉じないまま画面を離れる・ページを閉じるときに、預かった答えを入れる */
export function useCommitOnLeave(): void {
	useEffect(() => {
		const commit = () => commitAnswers();
		addEventListener("pagehide", commit);
		return () => {
			removeEventListener("pagehide", commit);
			commit();
		};
	}, []);
}
