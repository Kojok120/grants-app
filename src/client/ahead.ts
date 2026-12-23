// 制度ごとの日程と「先に知っておくこと」(src/data/ahead.json) を後から読む。
// programs.json の 3 倍ほどの大きさがあり、全部の画面が最初に読むファイルに入れないため import() で分ける
import { useEffect, useState } from "preact/hooks";
import { AheadFileSchema, type AheadFile } from "../shared/ahead.ts";

let loading: Promise<AheadFile> | null = null;

/** 1 回だけ読む。失敗したら次に呼んだときに読み直す */
export function loadAhead(): Promise<AheadFile> {
	loading ??= import("../data/ahead.json")
		// 自前で書き出したファイルでも、形が崩れていれば (根拠の文の欄が混じったときも) 読み込みで止める
		.then((m) => AheadFileSchema.parse(m.default))
		.catch((e: unknown) => {
			loading = null;
			throw e;
		});
	return loading;
}

export type AheadState = { status: "loading" } | { status: "ready"; file: AheadFile } | { status: "error" };

export function useAhead(): AheadState {
	const [s, set] = useState<AheadState>({ status: "loading" });
	useEffect(() => {
		let live = true;
		loadAhead().then(
			(file) => live && set({ status: "ready", file }),
			() => live && set({ status: "error" }),
		);
		return () => {
			live = false;
		};
	}, []);
	return s;
}
