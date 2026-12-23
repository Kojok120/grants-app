// 画面から AI を使う API (/api/read-hp・/api/rank・/api/draft) を呼ぶ部品。
// 進み具合 (NDJSON) を受けて onProgress に渡し、最後に結果を返す。取り決めは docs/api.md
// 進み具合には途中の中身 (content) が付く。provisional は照合の前の暫定のもの (確認前) で、最後の結果が正
// 失敗はすべて ApiCallError にする: HTTP の状態つきの JSON の失敗も、流れの中の error も同じ形 (code と detail)。
// 利用者向けの文は callErrors.ts、待つ画面の状態 (二重押し・中止) は call.ts、ほかの画面へ移っても続ける仕組みは jobs.ts
import {
	API_ERRORS,
	DraftSchema,
	NDJSON_TYPE,
	type ApiErrorCode,
	type DraftPreview,
	type DraftRequest,
	type DraftResponse,
	type Progress,
	type RankPreview,
	type RankRequest,
	type RankResponse,
	type ReadHpPreview,
	type ReadHpRequest,
	type ReadHpResponse,
} from "../shared/api.ts";
import { flushLines, parseEvent, splitLines } from "./ndjson.ts";

/**
 * 失敗のコード。API のコード (docs/api.md の表) のほかに:
 * - network: 通信が切れた・流れが結果の前に終わった
 * - aborted: signal で中止した
 * - bad_response: 応答の形が違う (画面とサーバーの版の食い違いなど)
 */
export type CallErrorCode = ApiErrorCode | "network" | "aborted" | "bad_response";

export class ApiCallError extends Error {
	readonly code: CallErrorCode;
	readonly detail: string | undefined;
	/** HTTP の状態 (流れの中の失敗・通信の失敗は null) */
	readonly status: number | null;
	constructor(code: CallErrorCode, detail?: string, status: number | null = null) {
		super(detail === undefined ? code : `${code}: ${detail}`);
		this.name = "ApiCallError";
		this.code = code;
		this.detail = detail;
		this.status = status;
	}
}

/**
 * 進み具合と途中の中身。content はそれまでの中身の全体 (差分ではない) なので、画面は受けるたびに置き換える。
 * content が null の行: 中身の無い行 (draft の修正) か、形を読めなかった行。中身は何も出さない
 */
export type ProgressWith<C> = Progress & { content: C | null };

export interface CallOptions<C = never> {
	/** サーバーで進んだことと途中の中身を受ける (何度も呼ばれる) */
	onProgress?: (p: ProgressWith<C>) => void;
	/** 中止する (ApiCallError の code が aborted になる) */
	signal?: AbortSignal;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

// ---------- 結果の形の確かめ (最上位の項目だけ。draft は下書きの全体) ----------

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const hasMeta = (x: Record<string, unknown>): boolean => typeof x.model === "string" && typeof x.fallback === "boolean";
const arrays = (x: Record<string, unknown>, keys: readonly string[]): boolean => keys.every((k) => Array.isArray(x[k]));

export const isReadHpResponse = (x: unknown): x is ReadHpResponse => isObject(x) && hasMeta(x) && isObject(x.fields) && arrays(x, ["notes", "activities", "track", "pages", "dropped"]);
export const isRankResponse = (x: unknown): x is RankResponse => isObject(x) && hasMeta(x) && arrays(x, ["picks", "skips", "peers"]) && typeof x.candidates === "number";
export const isDraftResponse = (x: unknown): x is DraftResponse => isObject(x) && hasMeta(x) && DraftSchema.safeParse(x.draft).success;

// ---------- 途中の中身の形の確かめ (最上位の項目だけ。知らない項目はそのまま通す) ----------

const provisionalOf = (x: unknown): Record<string, unknown> | null => (isObject(x) && isObject(x.provisional) ? x.provisional : null);

export const isReadHpPreview = (x: unknown): x is ReadHpPreview => {
	const p = provisionalOf(x);
	return isObject(x) && Array.isArray(x.pages) && p !== null && isObject(p.fields) && arrays(p, ["activities", "track"]);
};
export const isRankPreview = (x: unknown): x is RankPreview => {
	const p = provisionalOf(x);
	return isObject(x) && isObject(x.filter) && isObject(x.filter.excluded) && Array.isArray(x.filter.excluded.reasons) && typeof x.filter.advance === "number" && p !== null && arrays(p, ["picks", "skips", "peers"]);
};
export const isDraftPreview = (x: unknown): x is DraftPreview => {
	const p = provisionalOf(x);
	return p !== null && Array.isArray(p.sections) && (p.title === null || typeof p.title === "string") && (p.summary === null || typeof p.summary === "string");
};

/** 中身を読む (形が違えば null) */
const reader =
	<C,>(is: (x: unknown) => x is C) =>
	(x: unknown): C | null =>
		is(x) ? x : null;

// ---------- 3 つの API ----------

/** 団体のホームページから団体の情報を読み取る */
export const readHp = (req: ReadHpRequest, opts?: CallOptions<ReadHpPreview>): Promise<ReadHpResponse> => callApi("/api/read-hp", req, isReadHpResponse, opts, undefined, reader(isReadHpPreview));
/** 応募を勧める制度を選ぶ */
export const rank = (req: RankRequest, opts?: CallOptions<RankPreview>): Promise<RankResponse> => callApi("/api/rank", req, isRankResponse, opts, undefined, reader(isRankPreview));
/** 応募書類の下書きを作る (req.draft があれば修正する。修正のときは中身が付かない) */
export const draft = (req: DraftRequest, opts?: CallOptions<DraftPreview>): Promise<DraftResponse> => callApi("/api/draft", req, isDraftResponse, opts, undefined, reader(isDraftPreview));

const isApiErrorCode = (x: unknown): x is ApiErrorCode => API_ERRORS.some((c) => c === x);

/** 通信の失敗を ApiCallError にする (中止は aborted) */
function fromThrown(e: unknown, signal: AbortSignal | undefined): ApiCallError {
	if (e instanceof ApiCallError) return e;
	if (signal?.aborted || (e instanceof Error && e.name === "AbortError")) return new ApiCallError("aborted");
	return new ApiCallError("network", e instanceof Error ? e.message : undefined);
}

/** HTTP の状態つきの失敗 ({ error, detail }) */
async function httpError(res: Response): Promise<ApiCallError> {
	let raw: unknown = null;
	try {
		raw = await res.json();
	} catch {
		/* JSON でない (経路の途中のエラーのページなど) */
	}
	if (isObject(raw) && isApiErrorCode(raw.error)) return new ApiCallError(raw.error, typeof raw.detail === "string" ? raw.detail : undefined, res.status);
	return new ApiCallError("bad_response", `HTTP ${res.status}`, res.status);
}

/** 呼び出しの本体。fetchImpl はテストで差し替える。readContent は途中の中身を読む (形が違えば null) */
export async function callApi<T, C = never>(
	path: string,
	req: unknown,
	accept: (x: unknown) => x is T,
	opts: CallOptions<C> = {},
	fetchImpl: FetchLike = (i, init) => globalThis.fetch(i, init),
	readContent: (x: unknown) => C | null = () => null,
): Promise<T> {
	const { signal, onProgress } = opts;
	let res: Response;
	try {
		res = await fetchImpl(path, {
			method: "POST",
			headers: { "content-type": "application/json", accept: `${NDJSON_TYPE}, application/json;q=0.5` },
			body: JSON.stringify(req),
			signal,
		});
	} catch (e) {
		throw fromThrown(e, signal);
	}
	if (!res.ok) throw await httpError(res);
	// 流さない応答 (JSON) も受ける
	if (!(res.headers.get("content-type") ?? "").includes(NDJSON_TYPE)) {
		let body: unknown;
		try {
			body = await res.json();
		} catch (e) {
			throw signal?.aborted ? new ApiCallError("aborted") : new ApiCallError("bad_response", e instanceof Error ? e.message : undefined, res.status);
		}
		if (!accept(body)) throw new ApiCallError("bad_response", "結果の形が違う", res.status);
		return body;
	}
	if (!res.body) throw new ApiCallError("bad_response", "本文が無い", res.status);
	const reader = res.body.getReader();
	let pending: Uint8Array = new Uint8Array(0);
	let unreadable = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			let lines: string[];
			if (done) lines = flushLines(pending);
			else {
				const split = splitLines(pending, value);
				pending = split.pending;
				lines = split.lines;
			}
			for (const text of lines) {
				const ev = parseEvent(text);
				if (ev === null) {
					unreadable++;
					continue;
				}
				if (ev.type === "progress") {
					try {
						if (onProgress) {
							const { content, ...p } = ev;
							onProgress({ ...p, content: content === undefined ? null : readContent(content) });
						}
					} catch (e) {
						// 表示の不具合で呼び出しを止めない
						console.error(e);
					}
					continue;
				}
				if (ev.type === "error") throw new ApiCallError(ev.error, ev.detail);
				if (!accept(ev.body)) throw new ApiCallError("bad_response", "結果の形が違う");
				return ev.body;
			}
			if (done) break;
		}
	} catch (e) {
		throw fromThrown(e, signal);
	} finally {
		reader.cancel().catch(() => undefined);
	}
	// 結果の前に流れが終わった
	throw new ApiCallError(unreadable > 0 ? "bad_response" : "network", "結果の前に流れが終わった");
}
