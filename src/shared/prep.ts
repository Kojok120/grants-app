// おすすめの画面の「応募までに準備すること」に、利用者が書いた内容の形と計算の純粋関数。
// 置き場所は src/client/prep.ts (localStorage)。項目の文は AI が書いた見出しで、おすすめを選び直すと変わる。書いた内容は項目の文を鍵にして残す。
// 団体ごと (orgKey) に分け、ほかの団体の内容を画面に出さず、AI にも渡さない (応募書類に、別の団体の事実が入るため)。
// 下書きに反映済みの内容は、下書きの側 (StoredDraft の prep) に置く。作り直し・見本・削除のどれでも、下書きと食い違わない
import { z } from "zod";
import { LIMITS, type DraftRequest } from "./api.ts";
import { MANUAL_ORG, orgKey, type Profile } from "./profile.ts";

export const PrepEntrySchema = z
	.object({
		/** 準備することの項目の文 (AI が書いた見出し) */
		item: z.string(),
		/** 利用者が書いた内容 (打ったまま) */
		text: z.string(),
	})
	.strict();
export type PrepEntry = z.infer<typeof PrepEntrySchema>;
export const StoredPrepSchema = z
	.object({
		/** 団体の鍵 (orgKey) → 制度の id → 書いた内容 */
		orgs: z.record(z.string(), z.record(z.string(), z.array(PrepEntrySchema))),
		/** 手入力の団体が後からホームページを読み取ったときの、その団体の鍵。手入力のときに作った下書きも、この団体のものとみなす */
		manualIs: z.string().optional(),
	})
	.strict();
export type StoredPrep = z.infer<typeof StoredPrepSchema>;
type Org = Pick<Profile, "source" | "hpUrl" | "orgName">;

export const prepOf = (s: StoredPrep | null, org: string, programId: string): PrepEntry[] | undefined => s?.orgs[org]?.[programId];
export const putPrep = (s: StoredPrep | null, org: string, programId: string, entries: PrepEntry[]): StoredPrep => ({ ...s, orgs: { ...s?.orgs, [org]: { ...s?.orgs[org], [programId]: entries } } });

/** 手入力の団体がホームページを読み取ったとき、書いた内容を読み取った側 (to) へ移す。同じ項目が既に書いてあれば、そちらを残す */
export function handOverPrep(s: StoredPrep | null, to: string): StoredPrep {
	const { [MANUAL_ORG]: mine = {}, ...orgs } = s?.orgs ?? {};
	const there = { ...orgs[to] };
	for (const [id, entries] of Object.entries(mine)) {
		const kept = (there[id] ?? []).filter(isWritten);
		there[id] = [...kept, ...entries.filter((e) => isWritten(e) && !kept.some((k) => k.item === e.item))];
	}
	return { orgs: { ...orgs, [to]: there }, manualIs: to };
}

/**
 * その下書きが、今の団体のものか。団体が入れ替わっても前の団体の下書きは残るので、書いた内容を反映してよいかをこれで決める。
 * 団体の記録が無い前の下書きは、手入力なら今の団体のもの (ホームページの団体から手入力には戻れない)、ホームページの団体なら団体名が同じものだけを今の団体のものとみなす
 */
export function isDraftOf(draft: { org?: string | undefined; input: string }, p: Org, s: StoredPrep | null): boolean {
	// 見本の下書きは別の場所にあり、見本の団体は 1 つだけ
	if (p.source === "sample") return true;
	const now = orgKey(p);
	if (draft.org !== undefined) return draft.org === now || (draft.org === MANUAL_ORG && s?.manualIs === now);
	return p.source === "manual" || madeName(draft.input) === (p.orgName?.trim() || undefined);
}

/** 下書きを作ったときの団体名 (draftInputKey の orgName)。無ければ、どの団体名とも同じでない null */
function madeName(input: string): string | null {
	try {
		const got = z.object({ orgName: z.string() }).safeParse(JSON.parse(input));
		return got.data?.orgName ?? null;
	} catch {
		return null;
	}
}

export const isWritten = (e: Pick<PrepEntry, "text">): boolean => e.text.trim() !== "";
/** 書いてあるものだけを、前後の空白を除いて。AI に送る・反映済みかを比べるのはこの形 */
export const writtenPrep = (entries: readonly PrepEntry[]): PrepEntry[] => entries.filter(isWritten).map(({ item, text }) => ({ item, text: text.trim() }));

/** 1 項目を書き換える。並びは変えない。いま書いている項目は空にしても残し (欄が動かないように)、ほかの空の項目は捨てる */
export function setPrepText(entries: readonly PrepEntry[], item: string, text: string): PrepEntry[] {
	const kept = entries.filter((e) => e.item === item || isWritten(e));
	return kept.some((e) => e.item === item) ? kept.map((e) => (e.item === item ? { item, text } : e)) : [...kept, { item, text }];
}

/**
 * 画面に並べる項目。今のおすすめの項目 (lacking) の後に、前のおすすめの項目に書いた内容を続ける。
 * opened は、この画面で開いた項目 (空にしても、離れるまで消さない)
 */
export function prepRows(lacking: readonly string[], entries: readonly PrepEntry[], opened: readonly string[] = []): PrepEntry[] {
	const items = new Set([...lacking, ...entries.filter((e) => isWritten(e) || opened.includes(e.item)).map((e) => e.item), ...opened]);
	return [...items].map((item) => ({ item, text: entries.find((e) => e.item === item)?.text ?? "" }));
}

/** 下書きに反映していない 1 項目。before=前に反映した内容 (足した項目は空)、text=今の内容 (消した項目は空) */
export interface PrepChange extends PrepEntry {
	before: string;
}

/** 書いた内容のうち、下書きに反映していないもの (足した・直した・消した)。applied は下書きに反映済みの内容 */
export function prepChanges(entries: readonly PrepEntry[], applied: readonly PrepEntry[]): PrepChange[] {
	const now = writtenPrep(entries);
	const changed = now.flatMap((e): PrepChange[] => {
		const before = applied.find((a) => a.item === e.item)?.text ?? "";
		return before === e.text ? [] : [{ ...e, before }];
	});
	const removed = applied.filter((a) => !now.some((e) => e.item === a.item)).map((a) => ({ item: a.item, text: "", before: a.text }));
	return [...changed, ...removed];
}

type PrepPart = Pick<DraftRequest, "prep">;
/** /api/draft の要求に足す分。changes は、今回の修正で反映するもの (書いた内容を全部送り、反映するものに before を付ける) */
export function prepRequest(entries: readonly PrepEntry[], changes: readonly PrepChange[] = []): PrepPart {
	const same = writtenPrep(entries).filter((e) => !changes.some((c) => c.item === e.item));
	// 項目の文は見出しにだけ使うので、長ければ切る
	const prep = [...changes, ...same].map((e) => ({ ...e, item: e.item.slice(0, LIMITS.prepItem) }));
	return prep.length > 0 ? { prep } : {};
}

/**
 * 反映するときの依頼の文。下書きの画面のやりとりに、利用者の依頼として残る。
 * 依頼の文にある数字と名前は、照合で事実として通る。項目の文 (AI が書いた見出し) を入れない
 */
export function reflectInstruction(changes: readonly PrepChange[]): string {
	const written = "「おすすめの制度」の画面で入力した「応募までに準備すること」の内容を、下書きに反映してください。";
	const removed = "「応募までに準備すること」から消した内容を、下書きから除いてください。";
	return [changes.some((c) => c.text !== "") && written, changes.some((c) => c.text === "") && removed].filter((x) => x !== false).join("\n");
}

/** ボタンが狭いときに折り返してよい所で分けたもの */
export const REFLECT_PARTS = ["入力を下書きに", "反映する"] as const;
export const REFLECT = REFLECT_PARTS.join("");

/** 入力欄の下の文。mine=その下書きが今の団体のもの (前の団体の下書きには反映できない)、canDraft=下書きを新しく作れる、creating=今作っている途中 (入力した内容は、その下書きには入らない) */
export function prepNote(s: { hasDraft: boolean; mine: boolean; canDraft: boolean; creating: boolean }): string {
	if (s.hasDraft && s.mine) return `入力した内容は自動で保存されます。応募書類の下書きに使うには、「${REFLECT}」を押してください。`;
	return !s.hasDraft && s.canDraft && !s.creating ? "入力した内容は自動で保存され、応募書類の下書きに使われます。" : "入力した内容は自動で保存されます。";
}
