// このブラウザに保存した情報を削除。元に戻せないので、同じ場所で確かめてから消す (下書きの「作り直す」と同じ作り)
import { useEffect, useRef, useState } from "preact/hooks";
import { eraseAll } from "../erase.ts";

type State = "idle" | "asking" | "done" | "failed";

export function AboutErase() {
	const [state, setState] = useState<State>("idle");
	const box = useRef<HTMLDivElement>(null);
	const was = useRef(state);
	// 押したボタンが消えるので、キーボードで続けられるように、替わりに出たもの (確認・結果の文・元のボタン) へ移す
	useEffect(() => {
		if (was.current !== state) box.current?.querySelector<HTMLElement>("[data-focus]")?.focus();
		was.current = state;
	}, [state]);
	return (
		<div class="ab-erase" ref={box}>
			{state === "asking" ? (
				<div class="ab-ask" role="group" aria-labelledby="erase-ask" tabIndex={-1} data-focus>
					<p id="erase-ask">団体の情報、おすすめの結果、「応募までに準備すること」に入力した内容、下書きをすべて削除します。元に戻せません。残したい下書きは、先にWord形式でダウンロードしてください。</p>
					<div class="ab-btns">
						<button type="button" class="btn" onClick={() => setState(eraseAll() ? "done" : "failed")}>
							削除する
						</button>
						<button type="button" class="btn btn2" onClick={() => setState("idle")}>
							やめる
						</button>
					</div>
				</div>
			) : state === "done" ? (
				<p tabIndex={-1} data-focus>
					このブラウザに保存した情報を削除しました。
				</p>
			) : (
				<>
					{state === "failed" && <p role="alert">削除できませんでした。ブラウザの設定から、このサイトのデータを削除してください。</p>}
					<button type="button" class="btn btn2" data-focus onClick={() => setState("asking")}>
						このブラウザに保存した情報を削除
					</button>
					<span class="sub">団体の情報、おすすめの結果、「応募までに準備すること」に入力した内容、下書きをすべて削除します。元に戻せません。</span>
				</>
			)}
		</div>
	);
}
