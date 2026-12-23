// 下書きの修正に添付した資料を、修正の要求の material にまとめる純粋関数。ファイルの読み取りは fileText.ts と src/client/readFile.ts
import { LIMITS } from "./api.ts";

/** 一度に添付できる資料の数 */
export const FILES_MAX = 10;

/** 依頼の文を書かずに資料だけを送るときの、依頼の文 */
export const MATERIAL_ONLY = "添付した資料の内容を、下書きに反映してください。";

export interface FailureText {
	/** 何が起きたか */
	what: string;
	/** 代わりの方法 */
	next: string;
}
export const TOO_MANY_FILES: FailureText = { what: `一度に添付できる資料は${FILES_MAX}件までです。`, next: "先に添付した資料を外すか、送信した後に添付してください。" };
/** 読み取りに使うプログラムを読み込めなかった (通信が切れた・サイトが新しい版になって前のファイルが無い) */
export const LOAD_FAILED: FailureText = { what: "資料を読み取れませんでした。", next: "インターネットの接続を確かめて、もう一度添付してください。それでも読み取れないときは、ページを再読み込みしてください。" };

/** ページの番号を「2ページ目」「2〜4、7ページ目」と書く。続く番号は 1 つにまとめる (小さい順に渡す) */
export function pagesText(pages: readonly number[]): string {
	const runs: [number, number][] = [];
	for (const n of pages) {
		const last = runs.at(-1);
		if (last && last[1] === n - 1) last[1] = n;
		else runs.push([n, n]);
	}
	return `${runs.map(([a, b]) => (a === b ? `${a}` : `${a}〜${b}`)).join("、")}ページ目`;
}

// ---------- つなぐ ----------

export interface Material {
	name: string;
	/** tidy した文字 */
	text: string;
}

/** 合わせて limit に収まるように分ける。短いものは全部入れ、長いものだけを同じ長さに切る (後から添付した資料が 1 字も入らないことを防ぐ) */
export function shareLimit(sizes: readonly number[], limit: number): number[] {
	const out = sizes.map(() => 0);
	let left = Math.max(0, limit);
	const order = sizes.map((n, i) => ({ n, i })).sort((a, b) => a.n - b.n);
	order.forEach(({ n, i }, k) => {
		const share = Math.min(n, Math.floor(left / (order.length - k)));
		out[i] = share;
		left -= share;
	});
	return out;
}

const NAME_MAX = 80;
const SEPARATOR = "\n\n";
/** 切ったことをモデルにも伝える。字数は書かない (資料にある数字とみなされ、下書きに書いても印が付かなくなるため) */
const CUT = "（長いため、途中まで）";
const heading = (name: string, cut: boolean): string => `資料: ${[...name.replace(/\s+/g, " ")].slice(0, NAME_MAX).join("")}${cut ? CUT : ""}\n`;

/** 資料を「資料: ファイル名」の見出しで区切って 1 つの文にする。uses は、それぞれの資料の先頭の何字を使うか */
export function joinMaterial(files: readonly Material[], limit: number = LIMITS.material): { text: string; uses: { used: number; total: number }[] } {
	const plain = files.map((f) => `${heading(f.name, false)}${f.text}`).join(SEPARATOR);
	if (plain.length <= limit) return { text: plain, uses: files.map((f) => ({ used: f.text.length, total: f.text.length })) };
	const overhead = files.reduce((n, f) => n + heading(f.name, true).length + SEPARATOR.length, 0);
	const parts = shareLimit(
		files.map((f) => f.text.length),
		limit - overhead,
	).map((n, i) => {
		const text = files[i]?.text ?? "";
		// 2 つで 1 字になる字 (𠮷 など) の途中では切らない
		return n < text.length ? text.slice(0, n).replace(/[\ud800-\udbff]$/, "") : text;
	});
	return {
		text: files.map((f, i) => `${heading(f.name, (parts[i] ?? "").length < f.text.length)}${parts[i] ?? ""}`).join(SEPARATOR),
		uses: files.map((f, i) => ({ used: (parts[i] ?? "").length, total: f.text.length })),
	};
}
