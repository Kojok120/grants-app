// 添付したファイルから、ブラウザの中で文字だけを取り出す (ファイルはサーバーに送らない)。
// このファイルは attachments.ts が、PDF と Word の読み取りはここが、使うときに初めて import() で読む (最初の読み込みを大きくしない)
import { decodeText, extOf, FILE_LIMITS, hasText, kindOf, ReadError, readErrorText, tidy, type FileKind } from "../shared/fileText.ts";
import type { FailureText } from "../shared/material.ts";

export interface ReadResult {
	text: string;
	/** 文字を取り出せなかったページの番号 (PDF だけ。1 から) */
	emptyPages: readonly number[];
}

const load = <T,>(p: Promise<T>): Promise<T> =>
	p.catch(() => {
		throw new ReadError("load_failed");
	});

async function extract(kind: FileKind, bytes: Uint8Array, signal: AbortSignal): Promise<ReadResult> {
	switch (kind) {
		case "pdf":
			return (await load(import("./readPdf.ts"))).readPdf(bytes, signal);
		case "docx":
			return { text: (await load(import("../shared/docxRead.ts"))).readDocx(bytes), emptyPages: [] };
		case "text":
			return { text: decodeText(bytes), emptyPages: [] };
	}
}

/** 読めなければ、その理由と代わりの方法を返す */
export async function readFile(file: File, signal: AbortSignal): Promise<ReadResult | FailureText> {
	const ext = extOf(file.name, file.type);
	try {
		return await read(file, kindOf(ext), signal);
	} catch (e) {
		return readErrorText(e instanceof ReadError ? e.code : "broken", ext);
	}
}

async function read(file: File, kind: FileKind | null, signal: AbortSignal): Promise<ReadResult> {
	if (kind === null) throw new ReadError("unsupported");
	if (file.size > FILE_LIMITS.bytes) throw new ReadError("too_large");
	let bytes: Uint8Array;
	try {
		bytes = new Uint8Array(await file.arrayBuffer());
	} catch {
		// 選んだ後に消した・動かしたファイルなど
		throw new ReadError("broken");
	}
	const got = await extract(kind, bytes, signal);
	const text = tidy(got.text);
	if (!hasText(text)) throw new ReadError("no_text");
	return { ...got, text };
}
