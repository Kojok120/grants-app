// 添付したファイルの、形式の見分け・文字コード・文字の整え方と、読めないときの文の純粋関数。
// 添付したときに初めて読む (src/client/readFile.ts)。最初の読み込みに入れない
import { LOAD_FAILED, type FailureText } from "./material.ts";

export const FILE_LIMITS = {
	/** 1 つのファイルの大きさ (バイト) */
	bytes: 20 * 1024 * 1024,
	/** PDF のページ数 */
	pages: 200,
} as const;

// ---------- 形式 ----------

export type FileKind = "pdf" | "docx" | "text";
const KINDS: Record<string, FileKind> = { pdf: "pdf", docx: "docx", txt: "text", md: "text", csv: "text" };
const MIME: Record<string, string> = { "application/pdf": "pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "text/plain": "txt", "text/markdown": "md", "text/csv": "csv" };
const SHEETS = ["xlsx", "xls", "xlsm", "ods", "numbers"];
const IMAGES = ["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "tif", "tiff", "bmp", "svg"];

/** 小文字の拡張子。名前に無ければ、ブラウザが付けた種類 (MIME) から */
export function extOf(name: string, type = ""): string {
	const ext = /\.([^.\s/\\]+)$/.exec(name)?.[1]?.toLowerCase();
	return ext ?? MIME[type.split(";")[0] ?? ""] ?? "";
}
export const kindOf = (ext: string): FileKind | null => (Object.hasOwn(KINDS, ext) ? (KINDS[ext] ?? null) : null);

// ---------- 読めないとき ----------

export type ReadFailure =
	/** 読めない形式 */
	| "unsupported"
	| "too_large"
	| "too_many_pages"
	| "password"
	| "broken"
	/** 文字が無い (画像だけの PDF・空のファイル) */
	| "no_text"
	/** 文字コードが分からない */
	| "encoding"
	/** 読み取りに使うプログラムを読み込めなかった */
	| "load_failed";

export class ReadError extends Error {
	readonly code: ReadFailure;
	constructor(code: ReadFailure) {
		super(code);
		this.name = "ReadError";
		this.code = code;
	}
}

const PASTE = "必要な文を入力欄に貼り付けてください。";
/** 画像の中の文は、写して貼り付けられない */
const TYPE = "必要な文を入力欄に入力してください。";

/** 何が起きたか (what) と、代わりの方法 (next)。ext は小文字の拡張子 */
export function readErrorText(code: ReadFailure, ext: string): FailureText {
	switch (code) {
		case "unsupported":
			if (SHEETS.includes(ext)) return { what: "Excelなどの表計算のファイルは読み取れません。", next: `PDFかCSV形式で保存して添付するか、${PASTE}` };
			// 画像を PDF にしても文字は取り出せないので、PDF は勧めない
			if (IMAGES.includes(ext)) return { what: "画像の中の文字は読み取れません。", next: TYPE };
			return { what: "この形式のファイルは読み取れません。", next: `PDFかWord形式（.docx）で保存して添付するか、${PASTE}` };
		case "too_large":
			return { what: `${FILE_LIMITS.bytes / 1024 / 1024}MBを超えるファイルは読み取れません。`, next: `必要なページだけのファイルにして添付するか、${PASTE}` };
		case "too_many_pages":
			return { what: `${FILE_LIMITS.pages}ページを超えるPDFは読み取れません。`, next: `必要なページだけのPDFにして添付するか、${PASTE}` };
		case "password":
			return { what: "パスワードで保護されたファイルは読み取れません。", next: `パスワードを外して保存したファイルを添付するか、${PASTE}` };
		case "broken":
			return { what: "ファイルが壊れている可能性があり、読み取れませんでした。", next: `ファイルを開けるときは、保存し直して添付してください。開けないときは、${TYPE}` };
		case "no_text":
			if (ext === "pdf") return { what: "このPDFの文字は読み取れませんでした。紙をスキャンしたPDFなど、画像だけのPDFは読み取れません。", next: TYPE };
			return { what: "このファイルには、読み取れる文字がありません。", next: `別のファイルを添付するか、${TYPE}` };
		case "encoding":
			return { what: "このファイルの文字を正しく読み取れませんでした。", next: `PDFかWord形式（.docx）で保存して添付するか、${PASTE}` };
		case "load_failed":
			return LOAD_FAILED;
	}
}

// ---------- 文字 ----------

/** テキストのファイルを文字にする。UTF-8 として正しければ UTF-8、そうでなければ Shift_JIS */
export function decodeText(bytes: Uint8Array): string {
	const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
	// 0 のバイトは、文字のファイルには無い (拡張子だけ .txt のファイル)
	if (utf16 === null && bytes.includes(0)) throw new ReadError("broken");
	for (const enc of utf16 ? [utf16] : ["utf-8", "shift_jis"]) {
		try {
			return new TextDecoder(enc, { fatal: true }).decode(bytes);
		} catch {
			/* 次の文字コードで試す */
		}
	}
	throw new ReadError("encoding");
}

/** 部首の字のうち、NFKC でふつうの漢字にならないもの (Mac で作った PDF から出てくる) */
const RADICALS: Record<string, string> = { "⺟": "母", "⺠": "民", "⻁": "虎", "⻄": "西", "⻅": "見", "⻆": "角", "⻉": "貝", "⻋": "車", "⻑": "長", "⻘": "青", "⻝": "食", "⻢": "馬", "⻣": "骨", "⻤": "鬼", "⻥": "魚", "⻦": "鳥", "⻨": "麦", "⻩": "黄", "⻫": "斉", "⻭": "歯", "⻯": "竜", "⻲": "亀" };

/** 改行をそろえ、制御文字・行末の空白・続く空行を除く。PDF から出てくる部首の字 (⾷ など) は、ふつうの漢字に戻す */
export const tidy = (s: string): string =>
	s
		.replace(/\r\n?|[\u2028\u2029\f\v]/g, "\n")
		.replace(/[\u0000-\u0008\u000e-\u001f\u007f\ufeff\ufffe\uffff]/g, "")
		.replace(/[\u2e80-\u2fd5]/g, (c) => RADICALS[c] ?? c.normalize("NFKC"))
		.replace(/[ \t\u3000]+(?=\n|$)/g, "")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/^\n+/, "")
		.trimEnd();

/** 読める文字があるか。字の対応が無い PDF は、読めない字 (私用領域・置き換えの字) ばかりになる */
export function hasText(s: string): boolean {
	const solid = s.replace(/\s/g, "");
	return solid !== "" && solid.replace(/[\ufffd\ue000-\uf8ff]/g, "").length * 2 > solid.length;
}
