// AI の結果 (rank・read-hp) をブラウザに置くときの形と、団体の情報が変わったかを見分ける純粋関数。
// 置き場所は src/client/results.ts と hpResult.ts (localStorage)。サーバーには保存しない
import { z } from "zod";
import { ANSWER_KEYS } from "./answers.ts";
import type { DraftRequest, RankRequest } from "./api.ts";
import { activitiesText, type Profile } from "./profile.ts";
import { RankResponseSchema, ReadHpResponseSchema } from "./sample.ts";

/** AI の結果を左右する団体の情報 */
type RankProfile = Pick<Profile, "answers" | "activities" | "need" | "works" | "track" | "trackEdits">;

/** 団体の情報から /api/rank の入力を作る。画面と見本を作るスクリプト (scripts/sample/build.ts) の両方が使う */
export function rankRequestOf(p: RankProfile): RankRequest {
	return { answers: p.answers, activities: activitiesText(p), need: p.need.trim() };
}

/** 団体の情報から /api/draft の入力を作る (修正のときは draft・instruction・material を足す) */
export function draftRequestOf(p: RankProfile & Pick<Profile, "orgName">, programId: string): DraftRequest {
	return { programId, orgName: p.orgName?.trim() || null, ...rankRequestOf(p) };
}

/**
 * rank の入力 (rankRequestOf) を決まった形の文字にする。これが変われば、置いてある結果は古い。
 * 答えの「未入力」(省略・null) は同じとみなし、自由記述の前後の空白は無視する
 */
export function rankInputKey(p: RankProfile): string {
	const req = rankRequestOf(p);
	const answers = Object.fromEntries(ANSWER_KEYS.map((k) => [k, req.answers[k] ?? null]));
	return JSON.stringify({ answers, activities: req.activities, need: req.need });
}

/** draft の入力を決まった形の文字にする。rank の入力に団体名を足したもの。これが変われば、置いてある下書きは変更前の情報で作ったもの */
export const draftInputKey = (p: RankProfile & Pick<Profile, "orgName">): string => JSON.stringify({ orgName: p.orgName?.trim() || null, rank: rankInputKey(p) });

export const StoredRankSchema = z
	.object({
		/** 結果を出したときの入力 (rankInputKey) */
		input: z.string(),
		/** 保存した時刻 (ISO 8601) */
		savedAt: z.string(),
		rank: RankResponseSchema,
	})
	.strict();
export type StoredRank = z.infer<typeof StoredRankSchema>;

export const StoredHpSchema = z
	.object({
		/** 読み取ったホームページ */
		url: z.string(),
		/** 保存した時刻 (ISO 8601) */
		savedAt: z.string(),
		readHp: ReadHpResponseSchema,
	})
	.strict();
export type StoredHp = z.infer<typeof StoredHpSchema>;

/** 置いてある結果が、今の団体の情報で出したものでないか */
export const isStale = (stored: Pick<StoredRank, "input">, p: RankProfile): boolean => stored.input !== rankInputKey(p);
