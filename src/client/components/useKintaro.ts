// 走る金太郎を画面に出す。動きの部品 (src/client/kintaro/) は、使うときに import() で読む。
// 使い方:
// 1. 動く範囲の要素に data-kt-stage、線になる要素に data-kt の印を付ける (印の名前は kintaro/stage.ts)
// 2. 動く範囲の中に <div class="kt-layer" ref={kt.layer} aria-hidden="true" /> を置く
// 3. 止まった絵に away={kt.away} を渡す (場所を空けたまま隠れる)。見出しや枠と横に並ぶ絵は、空きが残らないよう kt.moving のあいだ描かない
// 端末の「動きを減らす」設定のときと、部品を読み込めない・途中で失敗したときは、away が偽のまま (偽に戻り)、止まった絵が出る。
// 画面を離れる・on が偽になると、コマ・タイマー・監視・土けむりを全部片付ける
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { SceneName } from "../kintaro/scenes.ts";

const REDUCE = "(prefers-reduced-motion: reduce)";

interface Options {
	/** 出すか */
	on?: boolean;
	/** 止まった絵を、はじめから隠しておく (走ってきてから止まった絵に替わる場面) */
	startsAway?: boolean;
}
interface KintaroRun {
	layer: RefObject<HTMLDivElement | null>;
	/** 止まった絵を隠す */
	away: boolean;
	/** 動きを出す (設定で減らしていない・失敗していない) */
	moving: boolean;
}

export function useKintaro(name: SceneName, { on = true, startsAway = false }: Options = {}): KintaroRun {
	const layer = useRef<HTMLDivElement>(null);
	const changed = useRef<(() => void) | null>(null);
	const [reduced, setReduced] = useState(() => matchMedia(REDUCE).matches);
	const [failed, setFailed] = useState(false);
	/** 場面が決めた、止まった絵を隠すか。まだ決めていなければ null */
	const [hidden, setHidden] = useState<boolean | null>(null);
	const moving = on && !reduced && !failed;

	useEffect(() => {
		const query = matchMedia(REDUCE);
		const update = () => setReduced(query.matches);
		query.addEventListener("change", update);
		return () => query.removeEventListener("change", update);
	}, []);

	useEffect(() => {
		if (!moving) return;
		const run = new AbortController();
		const start = async () => {
			const { play } = await import("../kintaro/scenes.ts");
			if (run.signal.aborted || !layer.current) return;
			const playing = play(name, { layer: layer.current, signal: run.signal, startsAway, hideStill: setHidden });
			changed.current = playing.changed;
			await playing.ended;
		};
		start().catch((e: unknown) => {
			if (run.signal.aborted) return;
			// 飾りなので、画面には出さずに止まった絵へ戻す
			console.error(e);
			setFailed(true);
		});
		return () => {
			run.abort();
			changed.current = null;
			setHidden(null);
		};
	}, [name, moving]);

	// 届いた中身を画面に出した直後に、動きの側へ知らせる
	useLayoutEffect(() => changed.current?.());

	return { layer, away: moving && (hidden ?? startsAway), moving };
}
