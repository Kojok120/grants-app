// Word (.docx) から文字を取り出す純粋関数。zip を開き、本文と脚注の XML を順に読む。
// 変更履歴で消した文・ふりがな・コメント・ヘッダーは取り出さない
import { unzipSync } from "fflate";
import { ReadError } from "./fileText.ts";

/** 開いた後の大きさの上限 (1 つの XML)。小さな zip から大きな中身が出てくるファイルで画面を止めないため */
const XML_MAX = 50 * 1024 * 1024;

const TOKEN = /<!--[\s\S]*?-->|<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
/** 中の文字を使わない要素: 設定 (w:tab は字下げの位置の定義)・古い版の Word 向けの写し・ふりがな・移動の元 */
const SKIP = new Set(["w:pPr", "w:rPr", "w:sectPr", "mc:Fallback", "w:rt", "w:moveFrom"]);
const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

const unescapeXml = (s: string): string =>
	s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex?: string, dec?: string, name?: string) => {
		if (name !== undefined) return NAMED[name] ?? all;
		const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(dec);
		return code <= 0x10ffff ? String.fromCodePoint(code) : "";
	});

/** 本文の XML を文字にする。段落ごとに改行し、表は 1 行を 1 行に、セルをタブで区切る */
export function docxXmlText(xml: string): string {
	const out: string[] = [];
	let skip: { name: string; depth: number } | null = null;
	let inText = false;
	const dropNewlines = () => {
		while (out.at(-1) === "\n") out.pop();
	};
	for (const [, close, name, , self, text] of xml.matchAll(TOKEN)) {
		if (name === undefined) {
			if (inText && skip === null && text !== undefined) out.push(unescapeXml(text));
			continue;
		}
		const [isClose, isSelf] = [close === "/", self === "/"];
		if (skip !== null) {
			if (name === skip.name && !isSelf) skip.depth += isClose ? -1 : 1;
			if (skip.depth === 0) skip = null;
			continue;
		}
		if (!isClose && !isSelf && SKIP.has(name)) {
			skip = { name, depth: 1 };
			continue;
		}
		if (name === "w:t" || name === "m:t") inText = !isClose && !isSelf;
		else if (name === "w:tab" && !isClose) out.push("\t");
		else if ((name === "w:br" || name === "w:cr") && !isClose) out.push("\n");
		else if (name === "w:p" && (isClose || isSelf)) out.push("\n");
		else if (name === "w:tc" && isClose) {
			dropNewlines();
			out.push("\t");
		} else if (name === "w:tr" && isClose) {
			if (out.at(-1) === "\t") out.pop();
			out.push("\n");
		}
	}
	return out.join("");
}

/** 本文の場所。ふつうは word/document.xml だが、document2.xml のものもある */
function mainPath(rels: string | undefined): string {
	for (const [tag] of (rels ?? "").matchAll(/<Relationship\b[^>]*>/g)) {
		const target = /\bTarget="([^"]+)"/.exec(tag)?.[1];
		if (target && /\bType="[^"]*\/officeDocument"/.test(tag)) return target.replace(/^\//, "");
	}
	return "word/document.xml";
}

export function readDocx(bytes: Uint8Array): string {
	// パスワードつきの .docx は zip でなく、古い形式の入れ物になる
	if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new ReadError("password");
	const open = (want: (name: string) => boolean): Record<string, string> => {
		let files: Record<string, Uint8Array>;
		try {
			files = unzipSync(bytes, {
				filter: (f) => {
					if (!want(f.name)) return false;
					if (f.originalSize > XML_MAX) throw new ReadError("too_large");
					return true;
				},
			});
		} catch (e) {
			throw e instanceof ReadError ? e : new ReadError("broken");
		}
		return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new TextDecoder().decode(v)]));
	};
	const main = mainPath(open((n) => n === "_rels/.rels")["_rels/.rels"]);
	const notes = ["footnotes", "endnotes"].map((x) => `${main.replace(/[^/]*$/, "")}${x}.xml`);
	const parts = open((n) => n === main || notes.includes(n));
	const body = parts[main];
	if (body === undefined) throw new ReadError("broken");
	return [body, ...notes.flatMap((n) => parts[n] ?? [])].map(docxXmlText).join("\n");
}
