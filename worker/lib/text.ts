// ページの本文の整形と、引用の照合に使う正規化 (純粋関数)

const NAMED: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	ensp: " ",
	emsp: " ",
	thinsp: " ",
	copy: "©",
	reg: "®",
	trade: "™",
	hellip: "…",
	mdash: "—",
	ndash: "–",
	middot: "·",
	laquo: "«",
	raquo: "»",
	lsquo: "‘",
	rsquo: "’",
	ldquo: "“",
	rdquo: "”",
	yen: "¥",
	times: "×",
};

/** HTML の文字参照を文字に戻す (HTMLRewriter の text は参照をそのまま渡すため) */
export function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, body: string) => {
		if (body.startsWith("#")) {
			const n = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
			return Number.isFinite(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m;
		}
		return NAMED[body.toLowerCase()] ?? m;
	});
}

/** 行ごとに前後の空白を落とし、空行を詰める */
export function tidyText(s: string): string {
	return s
		.replace(/[ \t\u00a0\u3000\f\v]+/g, " ")
		.split(/\r\n|\r|\n/)
		.map((l) => l.trim())
		.filter((l) => l !== "")
		.join("\n");
}

/**
 * 2 ページ目以降で、前のページにもあった行のうち、長い行 (12 字以上) とリンクの文字 (メニュー) を落とす。
 * ヘッダー・フッター・メニューの繰り返しを減らすため。短い行 (表の項目名など) は残す。元は hp.py の crawl
 */
export function dropRepeatedLines(pages: readonly string[], linkTexts: ReadonlySet<string> = new Set()): string[] {
	const seen = new Set<string>();
	return pages.map((text) => {
		const kept: string[] = [];
		for (const line of text.split("\n")) {
			if (!seen.has(line) || (line.length < 12 && !linkTexts.has(line))) kept.push(line);
			seen.add(line);
		}
		return kept.join("\n");
	});
}

/** 文字数で切る (サロゲートペアを割らない) */
export function clip(s: string, max: number): string {
	if (s.length <= max) return s;
	const cut = s.slice(0, max);
	return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** 照合用の正規化: 全角・半角をそろえ (NFKC)、空白をすべて除く */
export const norm = (s: string): string => s.normalize("NFKC").replace(/\s+/g, "");

/** Content-Type の charset、なければ先頭の <meta charset> / http-equiv から文字コードを読む。分からなければ utf-8 */
export function sniffCharset(contentType: string | null, head: string): string {
	const fromHeader = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType ?? "");
	if (fromHeader?.[1]) return fromHeader[1].toLowerCase();
	const meta = /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head);
	if (meta?.[1]) return meta[1].toLowerCase();
	return "utf-8";
}
