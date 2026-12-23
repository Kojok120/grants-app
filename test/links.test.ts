import { test } from "node:test";
import assert from "node:assert/strict";
import { pickLinks, scoreLink, stripTracking } from "../worker/lib/links.ts";

const base = new URL("https://www.example-npo.jp/");
const paths = (urls: URL[]): string[] => urls.map((u) => u.pathname + u.search);

test("リンクの優先順位: 団体の説明 (概要・沿革・理念) → 事業 → そのほか", () => {
	const links = [
		{ href: "/news/", text: "お知らせ" },
		{ href: "/activity/", text: "活動内容" },
		{ href: "/about/", text: "団体概要" },
		{ href: "/staff/", text: "スタッフ紹介" },
		{ href: "/history", text: "沿革" },
	];
	const got = paths(pickLinks(links, base, 11));
	assert.deepEqual(got.slice(0, 3), ["/about/", "/history", "/activity/"]);
	assert.ok(got.includes("/staff/"));
	assert.ok(got.indexOf("/news/") > got.indexOf("/staff/"));
});

test("リンクの優先順位: 別のホスト・ファイル・問い合わせ・個人情報・最初のページ自身・重複・日付のアーカイブは除く", () => {
	const links = [
		{ href: "https://other.example.com/about/", text: "about" },
		{ href: "https://example-npo.jp/about/", text: "www の無いホスト" },
		{ href: "/report2025.pdf", text: "事業報告書" },
		{ href: "/contact/", text: "お問い合わせ" },
		{ href: "/privacy/", text: "プライバシーポリシー" },
		{ href: "mailto:info@example-npo.jp", text: "メール" },
		{ href: "#main", text: "本文へ" },
		{ href: "/", text: "ホーム" },
		{ href: "/2025/04/", text: "2025年4月" },
		{ href: "/about/#top", text: "団体概要" },
		{ href: "/about/", text: "団体概要" },
	];
	assert.deepEqual(paths(pickLinks(links, base, 11)), ["/about/"]);
});

test("リンクの優先順位: 上限の数で切る。日本語のパスも読む", () => {
	const links = Array.from({ length: 20 }, (_, i) => ({ href: `/page${i}`, text: `ページ${i}` }));
	links.push({ href: "/%E6%B3%95%E4%BA%BA%E6%A6%82%E8%A6%81/", text: "" });
	const got = paths(pickLinks(links, base, 5));
	assert.equal(got.length, 5);
	assert.equal(got[0], "/%E6%B3%95%E4%BA%BA%E6%A6%82%E8%A6%81/");
});

test("リンクの点数: 深い階層とクエリは下げる", () => {
	assert.ok(scoreLink(new URL("https://a.jp/about/"), "") > scoreLink(new URL("https://a.jp/x/y/z/about/"), ""));
	assert.ok(scoreLink(new URL("https://a.jp/about/"), "") > scoreLink(new URL("https://a.jp/about/?p=1"), ""));
	assert.ok(scoreLink(new URL("https://a.jp/contact/"), "団体概要") < 0);
});

test("リンクの優先順位: 計測用のクエリは外して重ねず、クエリの語では点を付けない。ニュース・寄付は概要より後", () => {
	const links = [
		{ href: "/news/1/?utm_source=corporate_top&utm_medium=referral", text: "【冬の支援】お知らせ" },
		{ href: "/news/1/", text: "同じニュース" },
		{ href: "/donate/", text: "寄付について" },
		{ href: "/about/organization/", text: "団体概要" },
		{ href: "/about/history/", text: "沿革" },
	];
	const got = paths(pickLinks(links, base, 11));
	assert.deepEqual(got.slice(0, 2), ["/about/history/", "/about/organization/"]);
	assert.equal(got.filter((p) => p.startsWith("/news/1/")).length, 1);
	assert.ok(got.every((p) => !p.includes("utm_")));
	assert.equal(stripTracking(new URL("https://a.jp/x?id=3&utm_source=y&fbclid=z#top")).toString(), "https://a.jp/x?id=3");
});
