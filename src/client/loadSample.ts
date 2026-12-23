// 見本 (src/data/sample.json) を後から読む。大きいので、最初に読むファイルに入らないよう import() で分ける
import type { Sample } from "../shared/sample.ts";

let loading: Promise<Sample> | null = null;

/** 1 回だけ読む。失敗したら次に呼んだときに読み直す */
export function loadSample(): Promise<Sample> {
	loading ??= import("./sample.ts")
		.then((m) => m.SAMPLE)
		.catch((e: unknown) => {
			loading = null;
			throw e;
		});
	return loading;
}
