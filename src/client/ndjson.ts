// NDJSON (1 行 1 JSON) の流れを行に分けて読む (純粋関数)。
// 改行のバイト (0x0A) は UTF-8 の多バイト文字の途中に現れないので、バイトのまま改行で切り、1 行ずつ文字に直す。
// こうするとチャンクの境目で行や文字が切れても、残りを次のチャンクに回すだけで正しく分けられる
import { ErrorEventSchema, ProgressEventSchema, ResultEventSchema, type StreamEvent } from "../shared/api.ts";

const NL = 0x0a;

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
	if (a.byteLength === 0) return b;
	const out = new Uint8Array(a.byteLength + b.byteLength);
	out.set(a, 0);
	out.set(b, a.byteLength);
	return out;
}

/** 1 行分のバイトを文字にする (行末の \r と、空白だけの行は捨てる) */
function decodeLine(bytes: Uint8Array): string | null {
	const text = new TextDecoder("utf-8").decode(bytes).replace(/\r$/, "");
	return text.trim() === "" ? null : text;
}

/**
 * 前のチャンクの残り (pending) に新しいチャンクを足し、改行で終わった行と、まだ終わっていない残りに分ける。
 * 残りは次の呼び出しの pending に渡す
 */
export function splitLines(pending: Uint8Array, chunk: Uint8Array): { lines: string[]; pending: Uint8Array } {
	const buf = concat(pending, chunk);
	const lines: string[] = [];
	let start = 0;
	// 改行は新しいチャンクの中にしか無い (pending には改行が無い)
	for (let i = pending.byteLength; i < buf.byteLength; i++) {
		if (buf[i] !== NL) continue;
		const line = decodeLine(buf.subarray(start, i));
		if (line !== null) lines.push(line);
		start = i + 1;
	}
	return { lines, pending: buf.slice(start) };
}

/** 流れが終わったときの残り (最後の行に改行が無いとき) */
export function flushLines(pending: Uint8Array): string[] {
	const line = decodeLine(pending);
	return line === null ? [] : [line];
}

/** 1 行を読む。読めない行・知らない形の行は null (新しい段階が増えても古い画面が止まらないように、呼ぶ側で読み飛ばす) */
export function parseEvent(line: string): StreamEvent<unknown> | null {
	let raw: unknown;
	try {
		raw = JSON.parse(line);
	} catch {
		return null;
	}
	const progress = ProgressEventSchema.safeParse(raw);
	if (progress.success) return progress.data;
	const result = ResultEventSchema.safeParse(raw);
	if (result.success) return { type: "result", body: result.data.body };
	const error = ErrorEventSchema.safeParse(raw);
	if (error.success) return error.data;
	return null;
}
