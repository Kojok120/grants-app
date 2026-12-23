// HTTP の共通処理: JSON の応答、エラーの形、要求の本文の読み取り (大きさの上限と zod の検証)
import type { z } from "zod";
import { LIMITS, NDJSON_TYPE, type ApiError, type ApiErrorCode } from "../src/shared/api.ts";

export const STATUS: Record<ApiErrorCode, number> = {
	bad_request: 400,
	invalid_url: 400,
	payload_too_large: 413,
	unsupported_media_type: 415,
	forbidden_origin: 403,
	method_not_allowed: 405,
	not_found: 404,
	program_not_found: 404,
	rate_limited: 429,
	daily_limit: 429,
	fetch_failed: 422,
	robots_disallowed: 422,
	no_text: 422,
	refused: 422,
	model_failed: 502,
	busy: 503,
	not_configured: 500,
	data_unavailable: 500,
	internal_error: 500,
};

export const json = (data: unknown, status = 200): Response => Response.json(data, { status, headers: { "cache-control": "no-store" } });

export function fail(error: ApiErrorCode, detail?: string): Response {
	const body: ApiError = detail === undefined ? { error } : { error, detail };
	return json(body, STATUS[error]);
}

/** 別のサイトのページからの呼び出しを断る (Origin が付いていて、このサイトと違うとき) */
export function sameOrigin(request: Request): boolean {
	const origin = request.headers.get("origin");
	return origin === null || origin === new URL(request.url).origin;
}

/** 進み具合を NDJSON で受けたいか (Accept に application/x-ndjson がある) */
export const wantsStream = (request: Request): boolean => (request.headers.get("accept") ?? "").toLowerCase().includes(NDJSON_TYPE);

/** 呼び出し元の IP (Cloudflare が付ける)。保存はせず、Ledger の中で日ごとの塩を付けたハッシュにする */
export const clientIp = (request: Request): string => request.headers.get("cf-connecting-ip") ?? "unknown";

/** 本文を JSON として読み、zod で検証する。失敗はそのまま返せる Response */
export async function readBody<S extends z.ZodType>(request: Request, schema: S): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
	if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return { ok: false, response: fail("unsupported_media_type") };
	const declared = Number(request.headers.get("content-length") ?? "0");
	if (declared > LIMITS.bodyBytes) return { ok: false, response: fail("payload_too_large") };
	const reader = request.body?.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	if (reader) {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > LIMITS.bodyBytes) {
				await reader.cancel().catch(() => undefined);
				return { ok: false, response: fail("payload_too_large") };
			}
			chunks.push(value);
		}
	}
	const bytes = new Uint8Array(size);
	let at = 0;
	for (const c of chunks) {
		bytes.set(c, at);
		at += c.byteLength;
	}
	let raw: unknown;
	try {
		raw = JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		return { ok: false, response: fail("bad_request", "JSON として読めない") };
	}
	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		const detail = parsed.error.issues
			.slice(0, 5)
			.map((i) => `${i.path.join(".") || "(本文)"}: ${i.message}`)
			.join("; ");
		return { ok: false, response: fail("bad_request", detail) };
	}
	return { ok: true, data: parsed.data };
}
