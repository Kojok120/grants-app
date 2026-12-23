import { test } from "node:test";
import assert from "node:assert/strict";
import { DraftRequestSchema, LIMITS } from "../src/shared/api.ts";
import { decodeText, extOf, hasText, kindOf, ReadError, readErrorText, tidy, type ReadFailure } from "../src/shared/fileText.ts";
import { joinMaterial, MATERIAL_ONLY, pagesText, shareLimit } from "../src/shared/material.ts";

const bytes = (...xs: number[]) => new Uint8Array(xs);
const code = (want: ReadFailure) => (e: unknown) => e instanceof ReadError && e.code === want;

test("形式: 拡張子で見分ける (大文字も)。拡張子が無ければブラウザの付けた種類から", () => {
	const kind = (name: string, type?: string) => kindOf(extOf(name, type));
	assert.deepEqual(["決算書.PDF", "計画.v2.docx", "メモ.txt", "README.md", "名簿.csv"].map((n) => kind(n)), ["pdf", "docx", "text", "text", "text"]);
	assert.deepEqual(["古い.doc", "表.xlsx", "写真.HEIC", "拡張子なし", "constructor", "a.constructor"].map((n) => kind(n)), [null, null, null, null, null, null]);
	assert.equal(kind("拡張子なし", "application/pdf"), "pdf");
	assert.equal(kind("メモ", "text/plain;charset=utf-8"), "text");
});

test("読めないときの文: 代わりの方法が形式に合う。画像には PDF を勧めない", () => {
	assert.match(readErrorText("unsupported", "doc").next, /PDFかWord形式/);
	assert.match(readErrorText("unsupported", "xlsx").next, /PDFかCSV形式/);
	assert.doesNotMatch(readErrorText("unsupported", "jpg").next, /PDF|貼り付け/);
	assert.match(readErrorText("no_text", "pdf").what, /スキャン/);
	assert.doesNotMatch(readErrorText("no_text", "txt").what, /PDF/);
	assert.match(readErrorText("too_large", "pdf").what, /^20MB/);
	assert.doesNotMatch(readErrorText("encoding", "csv").what, /文字コード|UTF/);
});

test("文字を取り出せなかったページは番号で書き、続く番号はまとめる", () => {
	assert.equal(pagesText([3]), "3ページ目");
	assert.equal(pagesText([1, 3, 4, 5, 9]), "1、3〜5、9ページ目");
});

test("文字コード: UTF-8 (BOM つきも)・Shift_JIS・UTF-16。分からないものと、文字でないものは断る", () => {
	const s = "費目,金額\r\n冷蔵庫,280000";
	assert.equal(decodeText(new TextEncoder().encode(s)), s);
	assert.equal(decodeText(bytes(0xef, 0xbb, 0xbf, ...new TextEncoder().encode(s))), s);
	// 「費目,見積」と、機種依存の「①」を Shift_JIS で
	assert.equal(decodeText(bytes(0x94, 0xef, 0x96, 0xda, 0x2c, 0x8c, 0xa9, 0x90, 0xcf)), "費目,見積");
	assert.equal(decodeText(bytes(0x87, 0x40)), "①");
	assert.equal(decodeText(bytes(0xff, 0xfe, 0x42, 0x30, 0x0a, 0x00)), "あ\n");
	assert.throws(() => decodeText(bytes(0xff, 0xff, 0x41)), code("encoding"));
	assert.throws(() => decodeText(bytes(0x50, 0x4b, 0x00, 0x00)), code("broken"));
});

test("整える: 改行・制御文字・行末の空白・続く空行。PDF の部首の字はふつうの漢字に", () => {
	assert.equal(tidy("\r\n\r\n一行目 　\r\n\r\n\r\n\r\n二\u0000行\u0007目\f三\t四\n"), "一行目\n\n二行目\n三\t四");
	assert.equal(tidy("⼦ども⻝堂の⻑、⻘⽊さん"), "子ども食堂の長、青木さん");
	assert.equal(hasText(" \n　"), false);
	assert.equal(hasText("\ue001\ue002\ufffda"), false);
	assert.equal(hasText("あ"), true);
});

test("つなぐ: 「資料: ファイル名」の見出しで区切る。収まれば何も切らない", () => {
	const got = joinMaterial([{ name: "見積書.pdf", text: "冷蔵庫 28万円" }, { name: "名簿\n2.csv", text: "8人" }]);
	assert.equal(got.text, "資料: 見積書.pdf\n冷蔵庫 28万円\n\n資料: 名簿 2.csv\n8人");
	assert.deepEqual(got.uses, [{ used: 8, total: 8 }, { used: 2, total: 2 }]);
	assert.deepEqual(joinMaterial([]), { text: "", uses: [] });
});

test("切る: 短い資料は全部入れ、長いものだけを同じ長さに切る。切ったことと使う字数が分かり、API の上限を超えない", () => {
	assert.deepEqual(shareLimit([5, 100, 100], 65), [5, 30, 30]);
	assert.deepEqual(shareLimit([100, 5], 65), [60, 5]);
	assert.deepEqual(shareLimit([10], -3), [0]);
	const files = [
		{ name: "長い.pdf", text: "あ".repeat(50_000) },
		{ name: "短い.txt", text: "見積額は28万円です" },
		{ name: "長い2.docx", text: "い".repeat(29_000) },
	];
	const got = joinMaterial(files);
	assert.ok(got.text.length <= LIMITS.material && got.text.length > LIMITS.material - 100, String(got.text.length));
	assert.deepEqual(got.uses.map((u) => u.used === u.total), [false, true, false]);
	for (const [i, f] of files.entries()) assert.ok(got.text.includes(f.text.slice(0, got.uses[i]?.used)));
	assert.match(got.text, /^資料: 長い\.pdf（長いため、途中まで）\n/);
	assert.match(got.text, /資料: 短い\.txt\n見積額は28万円です\n/);
	// ちょうど上限なら切らない。1 字でも超えたら切る
	const name = "a.txt";
	const room = LIMITS.material - `資料: ${name}\n`.length;
	assert.deepEqual(joinMaterial([{ name, text: "う".repeat(room) }]).uses, [{ used: room, total: room }]);
	const over = joinMaterial([{ name, text: "う".repeat(room + 1) }]);
	assert.ok((over.uses[0]?.used ?? room) < room && over.text.length <= LIMITS.material);
});

test("切る: 2 つで 1 字になる字の途中では切らない", () => {
	for (const limit of [60, 61]) assert.doesNotMatch(joinMaterial([{ name: "a.txt", text: "𠮷".repeat(100) }], limit).text, /[\ud800-\udbff](?![\udc00-\udfff])/);
});

test("資料だけを送るときの依頼の文は、修正の要求として通る", () => {
	assert.equal(DraftRequestSchema.shape.instruction.safeParse(MATERIAL_ONLY).success, true);
});
