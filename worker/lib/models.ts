// 系統 (sonnet・opus) から、使えるモデルのうち一番新しい版を選ぶ (純粋関数)。版はコードに書かない
import type { Family } from "./pricing.ts";

export interface ListedModel {
	id: string;
	created_at: string;
	/** モデルの系統 (SDK の ModelInfo.line)。無い版もある */
	line?: string | null;
	lifecycle?: string | null;
}

/**
 * id が claude-<系統>- で始まり、created_at が一番新しいもの。
 * line が付いていれば系統と一致するものだけ、引退した版 (retired) は除く
 */
export function pickLatest(models: readonly ListedModel[], family: Family): string | null {
	let best: ListedModel | null = null;
	for (const m of models) {
		if (!m.id.startsWith(`claude-${family}-`)) continue;
		if (m.line !== undefined && m.line !== null && m.line !== family) continue;
		if (m.lifecycle === "retired") continue;
		const t = Date.parse(m.created_at);
		if (!Number.isFinite(t)) continue;
		if (!best || t > Date.parse(best.created_at)) best = m;
	}
	return best?.id ?? null;
}

/** 版の一覧を持つ時間 */
export const MODEL_CACHE_MS = 6 * 3_600_000;
