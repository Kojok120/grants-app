import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePath, parseRobots, robotsAllows, robotsFromFetch } from "../worker/lib/robots.ts";

const allows = (txt: string, path: string): boolean => robotsAllows({ kind: "rules", rules: parseRobots(txt) }, path);

test("robots.txt: * の組の Disallow に従い、ほかは読める", () => {
	const txt = "User-agent: *\nDisallow: /private/\nDisallow: /tmp\n";
	assert.equal(allows(txt, "/private/a.html"), false);
	assert.equal(allows(txt, "/tmp"), false);
	assert.equal(allows(txt, "/tmpfile"), false);
	assert.equal(allows(txt, "/about/"), true);
	assert.equal(allows(txt, "/"), true);
});

test("robots.txt: 名指しの組があれば * の組より優先する (大文字小文字・版は問わない)", () => {
	const txt = "User-agent: *\nDisallow: /\n\nUser-agent: Grants-App-Reader/2.0\nDisallow: /secret\n";
	assert.equal(allows(txt, "/about"), true);
	assert.equal(allows(txt, "/secret/x"), false);
	const other = "User-agent: googlebot\nDisallow: /\n";
	assert.equal(allows(other, "/about"), true);
});

test("robots.txt: 一番長く一致した規則に従い、同じ長さなら Allow。* と $ も使える", () => {
	const txt = "User-agent: *\nDisallow: /docs/\nAllow: /docs/about\nDisallow: /*.pdf$\nDisallow: /*?print=\n";
	assert.equal(allows(txt, "/docs/x"), false);
	assert.equal(allows(txt, "/docs/about.html"), true);
	assert.equal(allows(txt, "/files/report.pdf"), false);
	assert.equal(allows(txt, "/files/report.pdf.html"), true);
	assert.equal(allows(txt, "/page?print=1"), false);
	const tie = "User-agent: *\nDisallow: /a\nAllow: /a\n";
	assert.equal(allows(tie, "/a"), true);
});

test("robots.txt: 続けて書いた User-agent は 1 つの組、空の Disallow は何も禁じない、注釈は無視", () => {
	const txt = "# comment\nUser-agent: foo\nUser-agent: *\nDisallow: /x # 注釈\n\nUser-agent: bar\nDisallow:\n";
	assert.equal(allows(txt, "/x"), false);
	assert.equal(allows(txt, "/y"), true);
});

test("robots.txt: 日本語のパスは %XX にそろえて比べる", () => {
	const txt = "User-agent: *\nDisallow: /会員/\n";
	assert.equal(allows(txt, "/%E4%BC%9A%E5%93%A1/page"), false);
	assert.equal(allows(txt, "/%e4%bc%9a%e5%93%a1/page"), false);
	assert.equal(normalizePath("/a b"), "/a%20b");
});

test("robots.txt: 取りに行った結果。4xx は規則なし、5xx と通信の失敗はすべて読まない。/robots.txt 自体は常に読める", () => {
	assert.equal(robotsAllows(robotsFromFetch(404, null), "/anything"), true);
	assert.equal(robotsAllows(robotsFromFetch(503, null), "/anything"), false);
	assert.equal(robotsAllows(robotsFromFetch(null, null), "/"), false);
	// 断られた (規則) と、つながらない (unreachable) を分ける。crawl.ts はつながらないほうを fetch_failed で返す
	assert.deepEqual([robotsFromFetch(null, null).kind, robotsFromFetch(503, null).kind, robotsFromFetch(200, "User-agent: *\nDisallow: /\n").kind], ["unreachable", "unreachable", "rules"]);
	assert.equal(robotsAllows(robotsFromFetch(200, "User-agent: *\nDisallow: /\n"), "/robots.txt"), true);
	assert.equal(robotsAllows(robotsFromFetch(200, "User-agent: *\nDisallow: /\n"), "/about"), false);
});
