// AI を使う API の共通の流れ: IP ごとの回数と 1 日の額を確かめて見込みの額を確保し、終わったら実額で精算する。
// 要求が NDJSON を受けるなら (Accept: application/x-ndjson)、進み具合を 1 行ずつ流し、最後に結果か失敗を 1 行で返す。
// 精算は利用者が接続を切っても行う (処理ごと waitUntil に渡し、接続が切れたらモデルの呼び出しを中止して精算する)
import { IP_LIMITS, NDJSON_TYPE, type ApiErrorCode, type ProgressLine, type StreamEvent } from "../src/shared/api.ts";
import { jstToday } from "../src/shared/catalog.ts";
import { ModelError } from "./claude.ts";
import type { Endpoint } from "./config.ts";
import { CrawlError } from "./crawl.ts";
import { clientIp, fail, json, wantsStream } from "./http.ts";
import type { AdmitInput, AdmitResult } from "./ledger.ts";

export interface Metered<T> {
	body: T;
	costUsd: number;
	model: string;
}

/** Ledger (Durable Object) のうち、ここで使うもの。テストでは偽物に差し替える */
export interface LedgerApi {
	admit(input: AdmitInput): Promise<AdmitResult>;
	settle(id: string, actualUsd: number | null, model: string | null): Promise<void>;
}

/** 処理に渡すもの: 進み具合 (途中の中身つき) を伝える関数と、利用者が接続を切ったら立つ中止の合図 */
export interface RunScope {
	progress(p: ProgressLine): void;
	signal: AbortSignal;
}

/** 進み具合を捨て、中止もしない (JSON で返すときとテスト) */
export const quietScope = (): RunScope => ({ progress: () => undefined, signal: new AbortController().signal });

/** 何も送らない時間がこれを超えたら、同じ進み具合を送り直す (黙っている接続を経路で切られないように) */
export const HEARTBEAT_MS = 10_000;

export interface MeterArgs {
	ledger: LedgerApi;
	waitUntil: (p: Promise<unknown>) => void;
	endpoint: Endpoint;
	ip: string;
	/** NDJSON で進み具合を流すか */
	stream: boolean;
	estimateUsd: number;
	dailyLimitUsd: number;
	now: Date;
	heartbeatMs?: number;
}

/** 要求と実行の文脈から決まるもの (Ledger・waitUntil・IP・流すか) */
export function meterContext(request: Request, ctx: ExecutionContext): Pick<MeterArgs, "ledger" | "waitUntil" | "ip" | "stream"> {
	return { ledger: ctx.exports.Ledger.getByName("global"), waitUntil: (p) => ctx.waitUntil(p), ip: clientIp(request), stream: wantsStream(request) };
}

/** 処理の結果。error=null は利用者が接続を切った (返す相手がいない)。costUsd=null は額が分からない (確保した額のままにする) */
type Outcome<T> =
	| { ok: true; body: T; costUsd: number; model: string }
	| { ok: false; error: ApiErrorCode | null; detail?: string; costUsd: number | null; model: string | null };

async function execute<T>(endpoint: Endpoint, run: (scope: RunScope) => Promise<Metered<T>>, scope: RunScope): Promise<Outcome<T>> {
	try {
		const r = await run(scope);
		return { ok: true, body: r.body, costUsd: r.costUsd, model: r.model };
	} catch (e) {
		const gone = scope.signal.aborted;
		if (e instanceof ModelError) return { ok: false, error: gone || e.code === "aborted" ? null : e.code, costUsd: e.costUsd, model: e.model };
		if (e instanceof CrawlError) return { ok: false, error: gone ? null : e.code, detail: e.code === "invalid_url" ? e.message : undefined, costUsd: 0, model: null };
		// 想定外の失敗。モデルを呼んだ後かもしれないので、確保した額のままにする
		console.error(JSON.stringify({ event: "internal_error", endpoint, message: e instanceof Error ? e.message : String(e) }));
		return { ok: false, error: gone ? null : "internal_error", costUsd: null, model: null };
	}
}

export async function metered<T>(a: MeterArgs, run: (scope: RunScope) => Promise<Metered<T>>): Promise<Response> {
	const day = jstToday(a.now).iso;
	const adm = await a.ledger.admit({ day, endpoint: a.endpoint, ip: a.ip, ipLimit: IP_LIMITS[a.endpoint], estimateUsd: a.estimateUsd, dailyLimitUsd: a.dailyLimitUsd });
	if (!adm.ok) {
		console.log(JSON.stringify({ event: "rejected", endpoint: a.endpoint, reason: adm.error }));
		return fail(adm.error);
	}
	const settle = async (o: Outcome<T>): Promise<void> => {
		try {
			await a.ledger.settle(adm.id, o.costUsd, o.model);
		} catch (e) {
			console.error(JSON.stringify({ event: "settle_failed", endpoint: a.endpoint, message: e instanceof Error ? e.message.slice(0, 200) : "" }));
		}
	};
	if (a.stream) return streamed(a, (scope) => execute(a.endpoint, run, scope), settle);
	// JSON: 処理を waitUntil にも渡し、接続が切れても終わったら精算する
	const work = execute(a.endpoint, run, quietScope());
	a.waitUntil(work.then(settle));
	const o = await work;
	return o.ok ? json(o.body) : fail(o.error ?? "internal_error", o.detail);
}

const line = <T>(e: StreamEvent<T>): string => `${JSON.stringify(e)}\n`;

/** NDJSON で流す。処理は waitUntil に渡し、接続が切れたら中止の合図を立てる */
function streamed<T>(a: MeterArgs, work: (scope: RunScope) => Promise<Outcome<T>>, settle: (o: Outcome<T>) => Promise<void>): Response {
	const enc = new TextEncoder();
	const abort = new AbortController();
	let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
	let open = true;
	let lastAt = Date.now();
	let lastProgress: string | null = null;

	const gone = (): void => {
		if (!open) return;
		open = false;
		abort.abort();
		console.log(JSON.stringify({ event: "client_gone", endpoint: a.endpoint }));
	};
	const write = (text: string): void => {
		if (!open || !ctrl) return;
		try {
			ctrl.enqueue(enc.encode(text));
			lastAt = Date.now();
		} catch {
			gone();
		}
	};
	const close = (): void => {
		if (!open) return;
		open = false;
		try {
			ctrl?.close();
		} catch {
			/* 既に閉じている */
		}
	};
	const body = new ReadableStream<Uint8Array>({
		start(c) {
			ctrl = c;
		},
		cancel() {
			gone();
		},
	});
	const scope: RunScope = {
		signal: abort.signal,
		progress(p) {
			const text = line<T>({ type: "progress", ...p });
			if (text === lastProgress) return;
			lastProgress = text;
			write(text);
		},
	};
	const heartbeat = a.heartbeatMs ?? HEARTBEAT_MS;
	const task = (async () => {
		const timer = setInterval(
			() => {
				if (lastProgress !== null && Date.now() - lastAt >= heartbeat) write(lastProgress);
			},
			// 1 秒ごとに見る (送り直すのは黙っている時間が heartbeat を超えてから 1 秒以内)
			Math.max(1, Math.min(1000, Math.floor(heartbeat / 2))),
		);
		let o: Outcome<T>;
		try {
			o = await work(scope);
		} finally {
			clearInterval(timer);
		}
		if (o.ok) write(line<T>({ type: "result", body: o.body }));
		else if (o.error !== null) write(line<T>(o.detail === undefined ? { type: "error", error: o.error } : { type: "error", error: o.error, detail: o.detail }));
		close();
		await settle(o);
	})();
	a.waitUntil(task);
	return new Response(body, { headers: { "content-type": `${NDJSON_TYPE}; charset=utf-8`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
