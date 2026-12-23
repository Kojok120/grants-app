// localStorage の 1 つのキーに、形 (zod) を決めた値を 1 つ置く入れ物。団体の情報・rank の結果・read-hp の結果が使う。
// 使い方: const s = slot("grants-app:…:v1", Schema) を 1 回作り、s.get()・s.set(値か null)。画面では useSlot(s)
import { useEffect, useState } from "preact/hooks";
import type { z } from "zod";

export interface Slot<T> {
	get(): T | null;
	/** null で消す */
	set(next: T | null): void;
	/** いまの値が localStorage に置けているか。容量の上限などで置けなければ false (画面では値を使えるが、閉じると消える) */
	saved(): boolean;
	/** localStorage から読み直す (別のタブが書き換えたとき) */
	reload(): void;
	/** 変わったら呼ばれる。返り値で解除 */
	subscribe(f: () => void): () => void;
}

/** 作った入れ物全部。まとめて空にする (forgetAll) ときと読み直す (reloadAll) ときに使う */
const all = new Set<{ forget(): void; reload(): void; saved(): boolean }>();

/** 画面が持っている値だけを全部空にする。localStorage には触らない (消すのは src/client/erase.ts) */
export function forgetAll(): void {
	for (const s of all) s.forget();
}

/** 保存できている値を、localStorage から全部読み直す */
export function reloadAll(): void {
	for (const s of all) if (s.saved()) s.reload();
}

export function slot<T>(key: string, schema: z.ZodType<T>): Slot<T> {
	const listeners = new Set<() => void>();
	const read = (): T | null => {
		try {
			const s = globalThis.localStorage?.getItem(key);
			// 形の違うもの (古い版が置いたものなど) は無いものとして扱う
			return s ? (schema.safeParse(JSON.parse(s)).data ?? null) : null;
		} catch {
			/* 読めなければ無いものとして扱う */
			return null;
		}
	};
	let current = read();
	let saved = true;
	const notify = () => {
		for (const f of listeners) f();
	};
	const self: Slot<T> = {
		get: () => current,
		saved: () => saved,
		set(next) {
			current = next;
			try {
				const store = globalThis.localStorage;
				if (next === null) store?.removeItem(key);
				else store?.setItem(key, JSON.stringify(next));
				saved = store !== undefined;
			} catch {
				/* 保存できなくても画面は動かす。知らせるかどうかは saved() を見て画面が決める */
				saved = false;
			}
			notify();
		},
		reload() {
			current = read();
			saved = true;
			notify();
		},
		subscribe(f) {
			listeners.add(f);
			return () => void listeners.delete(f);
		},
	};
	all.add({
		forget() {
			current = null;
			saved = true;
			notify();
		},
		reload: self.reload,
		saved: self.saved,
	});
	return self;
}

export function useSlot<T>(s: Slot<T>): T | null {
	const [v, set] = useState(() => s.get());
	useEffect(() => {
		const update = () => set(() => s.get());
		// 最初の描画から購読までの間に変わった分
		update();
		return s.subscribe(update);
	}, [s]);
	return v;
}
