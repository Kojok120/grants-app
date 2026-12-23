// AI を使う API を 1 つ呼び、待つ画面に必要な状態 (進み具合・失敗・中止) を持つ部品。read-hp・rank・draft で共通。
// 呼び出しは画面でなくアプリが持つ (src/client/jobs.ts が作る)。ほかの画面へ移っても続き、終わったら結果を置く。
// 使い方: const c = useJob(job);  c.start(req)、c.cancel()、c.state で画面を分ける。
// - 二重に start しても呼び出しは 1 回 (終わるか中止するまで次は始まらない)
// - 中止すると signal を abort し、その後に届いた結果は捨てる。タブを閉じる・再読み込みすると、ブラウザが接続を切る
// - progress は届いた行でまるごと置き換える (答え直しで中身が空に戻れば、表示も空に戻る)
import { useEffect, useState } from "preact/hooks";
import { ApiCallError, type CallOptions, type ProgressWith } from "./api.ts";

export type CallState<C> =
	/** cancelled: 直前に中止した */
	| { status: "idle"; cancelled: boolean }
	/** startedAt: 始めた時刻 (Date.now())。Elapsed に渡す */
	| { status: "running"; startedAt: number; progress: ProgressWith<C> | null }
	| { status: "failed"; error: ApiCallError };

export type ApiCall<Q, R, C> = (req: Q, opts: CallOptions<C>) => Promise<R>;

export interface Runner<Q> {
	start(req: Q): void;
	cancel(): void;
}

/** 1 つの呼び出しを始める・中止する・終わりを知らせる本体 */
export function createRunner<Q, R, C>(call: ApiCall<Q, R, C>, onState: (s: CallState<C>) => void, onResult: (res: R, req: Q) => void): Runner<Q> {
	let running: AbortController | null = null;
	return {
		start(req) {
			if (running) return;
			const c = new AbortController();
			running = c;
			const startedAt = Date.now();
			onState({ status: "running", startedAt, progress: null });
			call(req, {
				signal: c.signal,
				onProgress: (progress) => {
					if (running === c) onState({ status: "running", startedAt, progress });
				},
			}).then(
				(res) => {
					if (running !== c) return;
					running = null;
					// 保存と画面の切り替えは呼ぶ側。同じ画面に残るときのために、待つ状態は終える
					onState({ status: "idle", cancelled: false });
					onResult(res, req);
				},
				(e: unknown) => {
					if (running !== c) return;
					running = null;
					onState({ status: "failed", error: e instanceof ApiCallError ? e : new ApiCallError("bad_response", String(e)) });
				},
			);
		},
		cancel() {
			if (!running) return;
			const c = running;
			running = null;
			c.abort();
			onState({ status: "idle", cancelled: true });
		},
	};
}

/** アプリが持つ呼び出し。画面を離れても続く */
export interface Job<Q, R, C> extends Runner<Q> {
	state(): CallState<C>;
	/** 最後に始めたときの入力 (片づけると null) */
	req(): Q | null;
	/** 成功したが、まだ見ていない */
	fresh(): boolean;
	/** まだ使っていない結果 (onResult が "hold" を返したとき)。使うか捨てるかしたら drop() */
	held(): R | null;
	/** 終わり・中止・失敗の知らせを見たことにして片づける。動いているあいだと、使っていない結果があるあいだは何もしない */
	seen(): void;
	/** 動いていれば中止し、知らせも結果も捨てる */
	drop(): void;
	/** 変わったら呼ばれる。返り値で解除 */
	subscribe(f: () => void): () => void;
}

/** 作った呼び出し全部。見本をやめたとき・保存した情報を消したときに、まとめて捨てる */
const all = new Set<{ sample: boolean; drop(): void }>();
/** sample=true なら見本の団体の分だけ */
export function dropJobs(only?: { sample: true }): void {
	for (const j of all) if (!only || j.sample) j.drop();
}

/** onResult は結果を置く。今は置かずに取っておくときは "hold" を返す */
export function createJob<Q, R, C>(call: ApiCall<Q, R, C>, onResult: (res: R, req: Q) => "hold" | void, sample = false): Job<Q, R, C> {
	const IDLE: CallState<C> = { status: "idle", cancelled: false };
	const listeners = new Set<() => void>();
	let state: CallState<C> = IDLE;
	let req: Q | null = null;
	let fresh = false;
	let held: R | null = null;
	const notify = () => {
		for (const f of [...listeners]) f();
	};
	const clear = () => {
		if (state === IDLE && !fresh && held === null && req === null) return;
		state = IDLE;
		fresh = false;
		held = null;
		req = null;
		notify();
	};
	const runner = createRunner(
		call,
		(s) => {
			state = s;
			notify();
		},
		(res, q) => {
			// 結果を置いてから知らせる (知らせを見て開いた画面に、前の結果が出ないように)
			held = onResult(res, q) === "hold" ? res : null;
			fresh = true;
			notify();
		},
	);
	const self: Job<Q, R, C> = {
		start(q) {
			if (state.status === "running") return;
			req = q;
			fresh = false;
			held = null;
			runner.start(q);
		},
		cancel: runner.cancel,
		state: () => state,
		req: () => req,
		fresh: () => fresh,
		held: () => held,
		seen() {
			if (state.status !== "running" && held === null) clear();
		},
		drop() {
			runner.cancel();
			clear();
		},
		subscribe(f) {
			listeners.add(f);
			return () => void listeners.delete(f);
		},
	};
	all.add({ sample, drop: self.drop });
	return self;
}

/** その呼び出しの画面で使う。画面を離れるとき、終わりの知らせを片づける (動いていれば続ける) */
export function useJob<Q, R, C>(job: Job<Q, R, C>): Runner<Q> & { state: CallState<C>; req: Q | null } {
	const [, tick] = useState(0);
	useEffect(() => {
		const update = () => tick((n) => n + 1);
		// 最初の描画から購読までの間に変わった分
		update();
		const off = job.subscribe(update);
		return () => {
			off();
			job.seen();
		};
	}, [job]);
	return { state: job.state(), req: job.req(), start: job.start, cancel: job.cancel };
}
