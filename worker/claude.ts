// Claude を呼ぶ部分。API ごとの処理は ModelCaller だけに頼るので、テストや鍵の無い環境では差し替えられる。
// 構造化出力 (betaZodOutputFormat) と、断られたときの server-side fallback (fallbacks: "default") を付けて呼ぶ
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaMessage, BetaRawMessageStreamEvent } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { z } from "zod";
import { MODEL_CACHE_MS, pickLatest, type ListedModel } from "./lib/models.ts";
import { messageCost, type Family, type Tokens } from "./lib/pricing.ts";
import type { ModelPiece } from "./lib/progress.ts";

export type Effort = "low" | "medium" | "high";

export interface ModelRequest<S extends z.ZodType> {
	/** 記録用 (read-hp・rank・draft) */
	endpoint: string;
	family: Family;
	effort: Effort;
	maxTokens: number;
	system: string;
	user: string;
	schema: S;
	/** 途中の出力を受ける (進み具合の表示用)。thinking は始まったことだけを渡し、中身は渡さない */
	onPiece?: (piece: ModelPiece) => void;
	/** 利用者が接続を切ったら中止する */
	signal?: AbortSignal;
}

export interface ModelResult<T> {
	output: T;
	/** 答えたモデル (fallback のときは fallback 先) */
	model: string;
	/** 頼んだモデル */
	requested: string;
	fallback: boolean;
	costUsd: number;
}

/** aborted=利用者が接続を切ったので中止した (伝える相手がいないので画面には返さない) */
export type ModelErrorCode = "refused" | "model_failed" | "busy" | "not_configured" | "aborted";

/** モデルの呼び出しの失敗。costUsd=分かる範囲で実際にかかった額 (分からなければ null。確保した額のままにする) */
export class ModelError extends Error {
	readonly code: ModelErrorCode;
	readonly costUsd: number | null;
	readonly model: string | null;
	constructor(code: ModelErrorCode, message: string, costUsd: number | null, model: string | null = null) {
		super(message);
		this.name = "ModelError";
		this.code = code;
		this.costUsd = costUsd;
		this.model = model;
	}
}

export interface ModelCaller {
	call<S extends z.ZodType>(req: ModelRequest<S>): Promise<ModelResult<z.infer<S>>>;
}

/** 系統ごとの最新の版。isolate の中で MODEL_CACHE_MS のあいだ持つ */
let modelCache: { at: number; models: ListedModel[] } | null = null;

async function latestModel(client: Anthropic, family: Family, now: number): Promise<string> {
	if (!modelCache || now - modelCache.at > MODEL_CACHE_MS) {
		const models: ListedModel[] = [];
		for await (const m of client.models.list({ limit: 100 })) models.push({ id: m.id, created_at: m.created_at, line: m.line, lifecycle: m.lifecycle });
		modelCache = { at: now, models };
	}
	const id = pickLatest(modelCache.models, family);
	if (!id) throw new ModelError("not_configured", `系統 ${family} のモデルが一覧に無い`, 0);
	return id;
}

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** 混んでいることを表すエラーの種類 (応答の途中に届く error の行は状態が無く、種類だけが分かる) */
const BUSY_TYPES = new Set(["overloaded_error", "rate_limit_error", "api_error"]);

/** API のエラーの区分 */
export function apiErrorCode(e: InstanceType<typeof Anthropic.APIError>): ModelErrorCode {
	if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError) return "busy";
	if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return "not_configured";
	if (e.status === undefined && e.type !== null && BUSY_TYPES.has(e.type)) return "busy";
	return "model_failed";
}

/** 一覧 (models.list) の失敗を ModelError にする。一覧は課金されないので額は 0。API のエラーでなければ null */
function fromListError(e: unknown): ModelError | null {
	return e instanceof Anthropic.APIError ? new ModelError(apiErrorCode(e), e.message, 0, null) : null;
}

/** 失敗した呼び出しの額を決めるのに使う、途中の写し (BetaMessage の一部) */
export interface UsageSnapshot {
	stop_reason: string | null;
	usage: Tokens & { iterations?: readonly (Tokens & { model?: string | null })[] | null };
}

/**
 * 失敗した呼び出しの額。
 * - 最後まで届いた応答 (stop_reason がある。解析の失敗・max_tokens など) は usage から数える
 * - 応答が始まる前に HTTP の状態つきで断られた (429・529・400 など) ものは課金されないので 0
 * - 出力の途中で切れた (stop_reason が届いていない)・通信のエラーは、どこまで課金されたかが分からないので null
 *   (確保した見込みの額のまま精算する。安全側)。途中の写しの usage は出力のトークンが最後まで増えないので使わない
 */
export function failureCost(e: unknown, snap: UsageSnapshot | null, family: Family): number | null {
	if (snap && snap.stop_reason !== null) return costOf(snap, family);
	if (snap === null && e instanceof Anthropic.APIError && typeof e.status === "number") return 0;
	return null;
}

/** 進み具合に使う出来事だけを取り出す (thinking は始まったことだけ。中身は渡さない) */
function piecesOf(event: BetaRawMessageStreamEvent): ModelPiece[] {
	if (event.type === "content_block_start") {
		const block = event.content_block;
		if (block.type === "thinking" || block.type === "redacted_thinking") return [{ type: "thinking" }];
		if (block.type === "text") return block.text === "" ? [{ type: "text_start" }] : [{ type: "text_start" }, { type: "text", delta: block.text }];
		return [];
	}
	if (event.type === "content_block_delta" && event.delta.type === "text_delta") return [{ type: "text", delta: event.delta.text }];
	return [];
}

function servedByFallback(m: BetaMessage): boolean {
	return (m.usage.iterations ?? []).some((it) => it.type === "fallback_message");
}

function costOf(m: UsageSnapshot, family: Family): number {
	return messageCost(
		{
			...m.usage,
			iterations: (m.usage.iterations ?? []).map((it) => ({ ...it, model: "model" in it ? (it.model ?? null) : null })),
		},
		family,
	);
}

export function createAnthropicCaller(apiKey: string): ModelCaller {
	const client = new Anthropic({ apiKey, maxRetries: 2 });
	return {
		async call<S extends z.ZodType>(req: ModelRequest<S>): Promise<ModelResult<z.infer<S>>> {
			const started = Date.now();
			// 呼ぶ前に接続が切れていたら呼ばない (かかった額は 0)
			if (req.signal?.aborted) throw new ModelError("aborted", "呼ぶ前に中止", 0);
			let requested: string;
			try {
				requested = await latestModel(client, req.family, started);
			} catch (e) {
				const me = e instanceof ModelError ? e : fromListError(e);
				if (!me) throw e;
				console.log(JSON.stringify({ event: "model_list_failed", endpoint: req.endpoint, code: me.code, message: me.message.slice(0, 200) }));
				throw me;
			}
			if (req.signal?.aborted) throw new ModelError("aborted", "呼ぶ前に中止", 0);
			const format = betaZodOutputFormat(req.schema);
			const stream = client.beta.messages.stream(
				{
					model: requested,
					max_tokens: req.maxTokens,
					system: req.system,
					messages: [{ role: "user", content: req.user }],
					thinking: { type: "adaptive" },
					output_config: { effort: req.effort, format },
					betas: [FALLBACK_BETA],
					fallbacks: "default",
				},
				{ signal: req.signal },
			);
			// 解析 (zod) に失敗しても stop_reason と usage を読めるよう、途中の写しを持っておく
			const last: { snap: BetaMessage | null } = { snap: null };
			const onPiece = req.onPiece;
			stream.on("streamEvent", (event, snap) => {
				last.snap = snap;
				if (!onPiece) return;
				try {
					for (const piece of piecesOf(event)) onPiece(piece);
				} catch (e) {
					// 進み具合の不具合でモデルの呼び出しを止めない
					console.error(JSON.stringify({ event: "progress_failed", endpoint: req.endpoint, message: e instanceof Error ? e.message.slice(0, 200) : "" }));
				}
			});
			const log = (m: BetaMessage | null, outcome: string, costUsd: number | null) =>
				console.log(
					JSON.stringify({
						event: "model_call",
						endpoint: req.endpoint,
						requested,
						served: m?.model ?? null,
						fallback: m ? servedByFallback(m) : null,
						stop_reason: m?.stop_reason ?? null,
						refusal_category: m?.stop_details?.category ?? null,
						input_tokens: m?.usage.input_tokens ?? null,
						output_tokens: m?.usage.output_tokens ?? null,
						cache_read: m?.usage.cache_read_input_tokens ?? null,
						cost_usd: costUsd,
						outcome,
						ms: Date.now() - started,
					}),
				);
			let msg: BetaMessage & { parsed_output: z.infer<S> | null };
			try {
				msg = await stream.finalMessage();
			} catch (e) {
				// 利用者が接続を切った。どこまで課金されたかは分からないので、確保した額のままにする (null)
				if (e instanceof Anthropic.APIUserAbortError || req.signal?.aborted) {
					log(last.snap, "aborted", null);
					throw new ModelError("aborted", "接続が切れたので中止", null, last.snap?.model ?? requested);
				}
				const snap = last.snap;
				const cost = failureCost(e, snap, req.family);
				if (e instanceof Anthropic.APIError) {
					// 応答の前に断られた (HTTP の状態つき) か、応答の途中に error の行が届いた・通信が切れた
					const code = apiErrorCode(e);
					log(snap, `api_error:${code}`, cost);
					throw new ModelError(code, e.message, cost, snap?.model ?? requested);
				}
				// 構造化出力の解析の失敗 (max_tokens で切れた・スキーマに合わない) と、途中で通信が切れた
				const refused = snap?.stop_reason === "refusal";
				log(snap, refused ? "refusal" : `parse_failed:${snap?.stop_reason ?? "no_message"}`, cost);
				throw new ModelError(refused ? "refused" : "model_failed", e instanceof Error ? e.message : String(e), cost, snap?.model ?? requested);
			}
			const cost = costOf(msg, req.family);
			if (msg.stop_reason === "refusal") {
				log(msg, "refusal", cost);
				throw new ModelError("refused", msg.stop_details?.explanation ?? "refused", cost, msg.model);
			}
			if (msg.stop_reason !== "end_turn" || msg.parsed_output === null) {
				log(msg, `bad_stop:${msg.stop_reason ?? "null"}`, cost);
				throw new ModelError("model_failed", `stop_reason=${msg.stop_reason ?? "null"}`, cost, msg.model);
			}
			log(msg, "ok", cost);
			return { output: msg.parsed_output, model: msg.model, requested, fallback: servedByFallback(msg), costUsd: cost };
		},
	};
}
