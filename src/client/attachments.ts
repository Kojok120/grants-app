// 下書きの修正に添付する資料の一覧と、読み取りの状態。中身はこの画面にいるあいだだけ持ち、どこにも保存しない。
// - 1 つずつ順に読む。読んでいる途中で外すと中止し、次へ進む
// - 読めなかったものは一覧に入れず、failures に理由を残す (次に添付したとき・送ったときに消える)
import { useEffect, useState } from "preact/hooks";
import { FILES_MAX, LOAD_FAILED, TOO_MANY_FILES, type FailureText } from "../shared/material.ts";
import type { ReadResult } from "./readFile.ts";

export interface Attachment {
	id: number;
	name: string;
	/** 読み取った文字。null は読み取り中 */
	read: ReadResult | null;
}
export interface AttachFailure extends FailureText {
	name: string;
}
export interface AttachState {
	items: readonly Attachment[];
	failures: readonly AttachFailure[];
}
export interface Attachments {
	add(files: readonly File[]): void;
	remove(id: number): void;
	/** 送ったので空にする */
	clear(): void;
	/** 中止・失敗のとき、送ったものを戻す */
	restore(items: readonly Attachment[]): void;
	/** 画面を離れるとき、読み取りを止める */
	stop(): void;
}

const EMPTY: AttachState = { items: [], failures: [] };

type Read = (file: File, signal: AbortSignal) => Promise<ReadResult | FailureText>;
/** 読み取りの部品は、添付したときに初めて読む */
const lazyRead: Read = async (file, signal) => (await import("./readFile.ts")).readFile(file, signal);

/** 画面に依らない本体 (テストはこれを使う) */
export function createAttachments(read: Read, onState: (s: AttachState) => void): Attachments {
	let state = EMPTY;
	let nextId = 1;
	let queue: Promise<void> = Promise.resolve();
	/** 読み取り中のもの (順番を待っているものを含む) */
	const reading = new Map<number, AbortController>();
	/** 一覧にあるものの元のファイル (同じファイルを 2 度添付しないため) */
	const keys = new Map<number, string>();
	const keyOf = (f: File): string => JSON.stringify([f.name, f.size, f.lastModified]);
	const set = (next: Partial<AttachState>) => {
		state = { ...state, ...next };
		onState(state);
	};
	const drop = (id: number) => state.items.filter((x) => x.id !== id);
	const abort = (id: number) => {
		reading.get(id)?.abort();
		reading.delete(id);
	};
	const readOne = async (id: number, file: File, signal: AbortSignal): Promise<void> => {
		if (signal.aborted) return;
		// 読み取りが中止に応じなくても、次のファイルへ進む
		const aborted = new Promise<null>((ok) => signal.addEventListener("abort", () => ok(null)));
		const got = await Promise.race([read(file, signal).catch(() => LOAD_FAILED), aborted]);
		if (got === null || signal.aborted) return;
		reading.delete(id);
		if ("text" in got) set({ items: state.items.map((x) => (x.id === id ? { ...x, read: got } : x)) });
		else set({ items: drop(id), failures: [...state.failures, { name: file.name, ...got }] });
	};
	return {
		add(files) {
			const items = [...state.items];
			const failures: AttachFailure[] = [];
			for (const file of files) {
				const key = keyOf(file);
				if (items.some((x) => keys.get(x.id) === key)) continue;
				if (items.length >= FILES_MAX) {
					failures.push({ name: file.name, ...TOO_MANY_FILES });
					continue;
				}
				const id = nextId++;
				const c = new AbortController();
				keys.set(id, key);
				reading.set(id, c);
				items.push({ id, name: file.name, read: null });
				queue = queue.then(() => readOne(id, file, c.signal));
			}
			set({ items, failures });
		},
		remove(id) {
			abort(id);
			set({ items: drop(id) });
		},
		clear() {
			for (const id of [...reading.keys()]) abort(id);
			set(EMPTY);
		},
		restore(items) {
			// 画面を離れて戻ったときは、別の一覧で付けた id が来る。次に付ける id と重ならないようにする
			nextId = Math.max(nextId, ...items.map((x) => x.id + 1));
			set({ items, failures: [] });
		},
		stop() {
			for (const id of [...reading.keys()]) abort(id);
		},
	};
}

export function useAttachments(): Attachments & AttachState {
	const [state, setState] = useState<AttachState>(EMPTY);
	const [api] = useState(() => createAttachments(lazyRead, setState));
	useEffect(() => api.stop, [api]);
	return { ...api, ...state };
}
