// Worker の設定 (cloudflare.config.ts の vars と secret) の検証と、API の共通の依存
import { z } from "zod";
import type { IP_LIMITS } from "../src/shared/api.ts";
import type { Program } from "../src/shared/programs.ts";
import type { ModelCaller } from "./claude.ts";
import { FAMILIES, type Family } from "./lib/pricing.ts";

const ConfigSchema = z.object({
	MODEL_READ: z.enum(FAMILIES),
	MODEL_RANK: z.enum(FAMILIES),
	MODEL_DRAFT: z.enum(FAMILIES),
	DAILY_LIMIT_USD: z.coerce.number().positive().max(1000),
	ANTHROPIC_API_KEY: z.string().min(1),
});

export interface Config {
	models: { read: Family; rank: Family; draft: Family };
	dailyLimitUsd: number;
	apiKey: string;
}

/** 設定が欠けていれば null (API は not_configured を返す) */
export function readConfig(env: unknown): Config | null {
	const r = ConfigSchema.safeParse(env);
	if (!r.success) {
		console.error(JSON.stringify({ event: "config_invalid", keys: r.error.issues.map((i) => i.path.join(".")) }));
		return null;
	}
	return { models: { read: r.data.MODEL_READ, rank: r.data.MODEL_RANK, draft: r.data.MODEL_DRAFT }, dailyLimitUsd: r.data.DAILY_LIMIT_USD, apiKey: r.data.ANTHROPIC_API_KEY };
}

export type Endpoint = keyof typeof IP_LIMITS;

/** API の処理が頼るもの。テストでは差し替える */
export interface Deps {
	programs: readonly Program[];
	makeCaller: (apiKey: string) => ModelCaller;
	now: () => Date;
}
