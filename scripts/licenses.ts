// 使っているソフトウェアのライセンス文を node_modules から集めて、1 つのテキストにする。vite.config.ts が /licenses.txt で配る。
// 対象は package.json の dependencies と、それが頼るもの全部 (dependencies を足せば自動で入る)。版と文は node_modules から読み、手で書かない
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface LicenseEntry {
	name: string;
	version: string;
	/** package.json の license (MIT など) */
	license: string;
	texts: string[];
}

interface Pkg {
	name: string;
	version: string;
	license?: string;
	dependencies?: Record<string, string>;
}

const readPkg = (dir: string): Pkg => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Pkg;
const read = (path: string): string => readFileSync(path, "utf8").replace(/^(?:[ \t]*\r?\n)+|\s+$/g, "");

/** dir のパッケージから見た、name のパッケージの場所 */
function resolve(name: string, from: string): string {
	for (let d = from; ; d = dirname(d)) {
		const at = join(d, "node_modules", name);
		if (existsSync(join(at, "package.json"))) return realpathSync(at);
		if (d === dirname(d)) throw new Error(`${name} が node_modules に見つかりません (${from} から)`);
	}
}

function entryOf(dir: string, direct: boolean): LicenseEntry {
	const { name, version, license = "" } = readPkg(dir);
	const texts = readdirSync(dir)
		.filter((f) => /^(licen[cs]e|notice|copying)/i.test(f))
		.sort()
		.map((f) => read(join(dir, f)));
	// 頼っている先には、文のファイルを入れずに package.json にだけ書いているものがある (standardwebhooks)
	if (texts.length === 0 && direct) throw new Error(`${name} にライセンス文のファイルがありません`);
	if (texts.length === 0) texts.push(`（配布物にライセンス文のファイルが入っていないため、package.json の記載だけを載せます：${license}）`);
	return { name, version, license, texts };
}

export function collectLicenses(root: string = fileURLToPath(new URL("..", import.meta.url))): LicenseEntry[] {
	const out = new Map<string, LicenseEntry>();
	const walk = (from: string, direct: boolean): void => {
		for (const name of Object.keys(readPkg(from).dependencies ?? {})) {
			const dir = resolve(name, from);
			if (out.has(dir)) continue;
			out.set(dir, entryOf(dir, direct));
			walk(dir, false);
		}
	};
	walk(realpathSync(root), true);

	// pdfjs-dist と一緒に配るもの: 日本語などの PDF を読む表 (cMap。vite.config.ts の pdfCmaps) と、legacy の版に組み込まれている core-js
	const pdf = resolve("pdfjs-dist", root);
	const { version } = readPkg(pdf);
	const coreJs = /https:\/\/github\.com\/zloirock\/core-js\/blob\/v([\d.]+)\/LICENSE/.exec(read(join(pdf, "legacy/build/pdf.mjs")))?.[1];
	if (!coreJs) throw new Error("pdfjs-dist に組み込まれた core-js の版が分かりません。まだ入っているかを確かめて、scripts/licenses.ts を直してください");
	// ビルドの道具のうち、配るファイルに短い処理が入るもの。同梱品の一覧 (配っていない) は除く
	const vite = resolve("vite", root);
	return [
		...out.values(),
		{ name: "pdfjs-dist の cMap (Adobe CMap Resources)", version, license: "BSD-3-Clause", texts: [read(join(pdf, "cmaps/LICENSE"))] },
		{ name: "core-js (pdfjs-dist に組み込み)", version: coreJs, license: "MIT", texts: [read(fileURLToPath(new URL("licenses/core-js.txt", import.meta.url)))] },
		{ name: "vite", version: readPkg(vite).version, license: "MIT", texts: [read(join(vite, "LICENSE.md")).split("\n# Licenses of bundled dependencies")[0]?.trim() ?? ""] },
	];
}

const RULE = "=".repeat(78);

/** 配るテキスト。先頭の BOM は、文字コードの指定が無くても日本語が読めるようにするため */
export function licenseText(entries: readonly LicenseEntry[]): string {
	return `\uFEFF${[
		"このサイトで使用しているソフトウェアと書体のライセンス",
		"",
		"ソフトウェア",
		...entries.map((e) => `- ${e.name} ${e.version}（${e.license}）`),
		"",
		"書体",
		"- IBM Plex Sans JP（SIL Open Font License 1.1）",
		"- BIZ UDPMincho（SIL Open Font License 1.1）",
		"書体はGoogle Fontsから読み込んでいます。このサイトからは配布していません。",
		"SIL Open Font License 1.1の全文：https://openfontlicense.org/open-font-license-official-text/",
		...entries.flatMap((e) => ["", RULE, `${e.name} ${e.version}（${e.license}）`, RULE, "", e.texts.join(`\n\n${"-".repeat(78)}\n\n`)]),
		"",
	].join("\n")}`;
}
