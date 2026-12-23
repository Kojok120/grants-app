// 使う額の計算と上限の判定 (純粋関数)。単価は系統ごと (USD / 100 万トークン)
export const FAMILIES = ["sonnet", "opus"] as const;
export type Family = (typeof FAMILIES)[number];

export const PRICES: Record<Family, { input: number; output: number }> = {
	sonnet: { input: 2, output: 10 },
	opus: { input: 4, output: 20 },
};
/** キャッシュの読み出しは入力の 0.05 倍、5 分のキャッシュの書き込みは 1.25 倍 */
export const CACHE_READ = 0.05;
export const CACHE_WRITE = 1.25;

export const isFamily = (s: string): s is Family => FAMILIES.some((f) => f === s);

/** モデルの id から系統 (claude-sonnet-5-6 → sonnet)。表に無い系統は null */
export function familyOf(model: string): Family | null {
	const m = /^claude-([a-z]+)-/.exec(model);
	const f = m?.[1] ?? "";
	return isFamily(f) ? f : null;
}

export interface Tokens {
	input_tokens: number | null;
	output_tokens: number | null;
	cache_read_input_tokens: number | null;
	cache_creation_input_tokens: number | null;
}

export function tokenCost(t: Tokens, family: Family): number {
	const p = PRICES[family];
	const usd =
		((t.input_tokens ?? 0) * p.input +
			(t.cache_read_input_tokens ?? 0) * p.input * CACHE_READ +
			(t.cache_creation_input_tokens ?? 0) * p.input * CACHE_WRITE +
			(t.output_tokens ?? 0) * p.output) /
		1_000_000;
	return usd;
}

/** 1 回の試行 (fallback で別のモデルが答えたときは試行ごとに来る) */
export interface Attempt extends Tokens {
	model: string | null;
}

/**
 * 応答全体の額。usage.iterations があればそれを足す (fallback のときは断った試行も含む)。
 * 表に無い系統のモデルは、高いほうの単価 (opus) で数える
 */
export function messageCost(usage: Tokens & { iterations?: readonly Attempt[] | null }, requested: Family): number {
	const priceFor = (model: string | null): Family => (model === null ? requested : (familyOf(model) ?? "opus"));
	const its = usage.iterations ?? [];
	if (its.length > 0) return its.reduce((s, a) => s + tokenCost(a, priceFor(a.model)), 0);
	return tokenCost(usage, requested);
}

/**
 * 呼ぶ前に確保する見込みの額。入力は 1 文字 1 トークンとみなし (日本語は 1 文字 1 トークン弱)、出力は max_tokens まで使うとみなす。
 * 実額はこれより小さいので、終わったら usage で直す
 */
export function estimateCost(family: Family, inputChars: number, maxTokens: number): number {
	return tokenCost({ input_tokens: inputChars + 2000, output_tokens: maxTokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, family);
}

export type Admission = "ok" | "rate_limited" | "daily_limit";

/** 受け付けるか。先に 1 日の額の上限、次に IP ごとの回数の上限を見る */
export function admit(input: { spentUsd: number; estimateUsd: number; dailyLimitUsd: number; ipCount: number; ipLimit: number }): Admission {
	if (input.spentUsd + input.estimateUsd > input.dailyLimitUsd) return "daily_limit";
	if (input.ipCount >= input.ipLimit) return "rate_limited";
	return "ok";
}
