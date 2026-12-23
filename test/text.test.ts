import { test } from "node:test";
import assert from "node:assert/strict";
import { clip, decodeEntities, dropRepeatedLines, norm, sniffCharset, tidyText } from "../worker/lib/text.ts";

test("文字参照を文字に戻す (名前・10 進・16 進)。知らない参照と壊れた参照はそのまま", () => {
	assert.equal(decodeEntities("A&amp;B &lt;p&gt; &#12354;&#x3044; &nbsp;&copy; &unknown; &#xD800;"), "A&B <p> あい  © &unknown; &#xD800;");
});

test("本文の整形: 行ごとに空白を詰め、空行を落とす", () => {
	assert.equal(tidyText("  団体概要 \n\n\t設立　　2015年\r\n   \n所在地"), "団体概要\n設立 2015年\n所在地");
});

test("繰り返しの行: 2 ページ目以降の長い行だけ落とし、短い行 (表の項目名) は残す", () => {
	const footer = "〒700-0000 岡山県岡山市北区1-2-3 電話 000-000-0000";
	const got = dropRepeatedLines([`ようこそ\n設立\n${footer}`, `団体概要\n設立\n2015年4月\n${footer}`]);
	assert.deepEqual(got, [`ようこそ\n設立\n${footer}`, "団体概要\n設立\n2015年4月"]);
});

test("繰り返しの行: メニュー (リンクの文字) は短くても 2 ページ目以降で落とす", () => {
	const menu = new Set(["団体概要", "お問い合わせ"]);
	assert.deepEqual(dropRepeatedLines(["団体概要\nお問い合わせ\n設立", "団体概要\nお問い合わせ\n設立\n2015年"], menu), ["団体概要\nお問い合わせ\n設立", "設立\n2015年"]);
});

test("文字数で切るとき、サロゲートペアを割らない", () => {
	assert.equal(clip("ab𠮷c", 3), "ab");
	assert.equal(clip("abc", 5), "abc");
});

test("照合の正規化: 全角・半角と空白の違いを無視する", () => {
	assert.equal(norm("ＮＰＯ法人　よりみち\n食堂 ２０１５年"), "NPO法人よりみち食堂2015年");
});

test("文字コード: Content-Type を先に見て、無ければ meta を見る", () => {
	assert.equal(sniffCharset("text/html; charset=Shift_JIS", ""), "shift_jis");
	assert.equal(sniffCharset("text/html", '<meta http-equiv="Content-Type" content="text/html; charset=EUC-JP">'), "euc-jp");
	assert.equal(sniffCharset(null, '<meta charset="utf-8">'), "utf-8");
	assert.equal(sniffCharset(null, "<html>"), "utf-8");
});
