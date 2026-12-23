// テスト用の制度と、モデルの偽物 (決めた答えを、頼まれたスキーマで検証してから返す)
import type { z } from "zod";
import type { Terms } from "../src/shared/gate.ts";
import type { Program } from "../src/shared/programs.ts";
import { ModelError, type ModelCaller, type ModelRequest } from "../worker/claude.ts";
import type { AdmitInput, AdmitResult } from "../worker/ledger.ts";

const TERMS: Terms = {
	company: "yes",
	npo: "yes",
	nonprofit: "yes",
	voluntary: "yes",
	individual: "yes",
	limits: {},
	prefs: [],
	base_ok_later: false,
	max_age_years: null,
	min_age_years: null,
	min_track_years: null,
	min_employees: null,
	min_members: null,
	needs_equity: false,
	needs_partner: false,
	english: false,
	pay: "prepaid",
};

export function program(id: string, p: Partial<Omit<Program, "terms">> & { terms?: Partial<Terms> } = {}): Program {
	const { terms, ...rest } = p;
	return {
		id,
		name: `制度${id}`,
		org: "架空財団",
		kind: "助成金",
		summary: "地域の福祉活動に助成する",
		amount: "上限 100 万円",
		opens: null,
		opensPart: null,
		opensBasis: null,
		closesPart: null,
		closes: "2027-02-01",
		dateBasis: "確定",
		url: "https://example.org/grant",
		onlyFor: null,
		givesMoney: true,
		resultPages: [],
		check: { state: "checked", unchecked: [], page: "", on: null, sources: [] },
		...rest,
		terms: { ...TERMS, ...terms },
	};
}

export interface Fake {
	caller: ModelCaller;
	seen: ModelRequest<z.ZodType>[];
}

export function fakeCaller(outputs: unknown[]): Fake {
	const seen: ModelRequest<z.ZodType>[] = [];
	return {
		seen,
		caller: {
			async call(req) {
				seen.push(req);
				const output = req.schema.parse(outputs.shift());
				return { output, model: "claude-test-9", requested: "claude-test-9", fallback: false, costUsd: 0.01 };
			},
		},
	};
}

/**
 * 途中の出力を流すモデルの偽物。考える → 答えの JSON を size 文字ずつ流す (each で 1 回ごとに待てる)。
 * signal が立ったら、本物と同じく ModelError("aborted") で止まる (額は分からないので null)
 */
export function streamingCaller(outputs: unknown[], opts: { size?: number; each?: (signal: AbortSignal | undefined) => Promise<void> } = {}): Fake & { aborted: () => boolean } {
	const seen: ModelRequest<z.ZodType>[] = [];
	let aborted = false;
	const size = opts.size ?? 40;
	return {
		seen,
		aborted: () => aborted,
		caller: {
			async call(req) {
				seen.push(req);
				const stop = (): never => {
					aborted = true;
					throw new ModelError("aborted", "接続が切れたので中止", null, "claude-test-9");
				};
				if (req.signal?.aborted) stop();
				const output = req.schema.parse(outputs.shift());
				const text = JSON.stringify(output);
				req.onPiece?.({ type: "thinking" });
				req.onPiece?.({ type: "text_start" });
				for (let i = 0; i < text.length; i += size) {
					await opts.each?.(req.signal);
					if (req.signal?.aborted) stop();
					req.onPiece?.({ type: "text", delta: text.slice(i, i + size) });
				}
				return { output, model: "claude-test-9", requested: "claude-test-9", fallback: false, costUsd: 0.01 };
			},
		},
	};
}

/** Ledger の偽物。admit は ok (または決めた失敗)、settle は呼ばれた引数を残す */
export function fakeLedger(reject?: "rate_limited" | "daily_limit") {
	const settled: { id: string; usd: number | null; model: string | null }[] = [];
	const admitted: AdmitInput[] = [];
	return {
		settled,
		admitted,
		async admit(input: AdmitInput): Promise<AdmitResult> {
			admitted.push(input);
			return reject ? { ok: false, error: reject } : { ok: true, id: `id-${admitted.length}` };
		},
		async settle(id: string, usd: number | null, model: string | null): Promise<void> {
			settled.push({ id, usd, model });
		},
	};
}
