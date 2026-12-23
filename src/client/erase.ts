// 「このブラウザに保存した情報を削除」。このアプリが localStorage に置いたもの (キーが grants-app: で始まるもの全部。見本の分と、制度ごとの下書きを含む) を消す。
// 開いている画面が持っている値も空にする。残すと、次の入力や AI の結果を置くときに、消した情報が書き戻される
import { dropJobs } from "./call.ts";
import { forgetAll, reloadAll } from "./slot.ts";

const PREFIX = "grants-app:";
/** 別のタブへの合図。書いてすぐ消す (storage のイベントだけが届く) */
const ERASED = "grants-app:erased";

/** 消せたら true。消せなかったら画面の値はそのままにする */
export function eraseAll(): boolean {
	try {
		const store = globalThis.localStorage;
		const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k) => k?.startsWith(PREFIX));
		for (const k of keys) if (k !== null && k !== undefined) store.removeItem(k);
		// 裏で動いている AI の処理も止める。続けると、終わったときに結果が書き戻される
		dropJobs();
		forgetAll();
		store.setItem(ERASED, "1");
		store.removeItem(ERASED);
		return true;
	} catch {
		return false;
	}
}

globalThis.addEventListener?.("storage", (e: StorageEvent) => {
	if (e.key !== ERASED || e.newValue === null) return;
	// 別のタブで消した。このタブの値を空にしてから開き直し、動いている AI の呼び出しと、入力の途中も捨てる。
	// ここで localStorage は消さない (止まっていたタブに合図が遅れて届いたとき、その後に入力した情報を消してしまう)
	forgetAll();
	location.reload();
});

// 別のページから「戻る」で、前の画面が止まったときのまま復元されたとき。止まっている間の合図は届かないので、読み直す
globalThis.addEventListener?.("pageshow", (e: PageTransitionEvent) => {
	if (e.persisted) reloadAll();
});
