import { test } from "node:test";
import assert from "node:assert/strict";
import { backTo, detailHref, readSearch, searchHref, type SearchState } from "../src/client/searchUrl.ts";

test("一覧の状態を URL から読む: 知らないまとまりは 条件に合う", () => {
	assert.deepEqual(readSearch(""), { tab: "match", q: "" });
	assert.deepEqual(readSearch("?tab=excluded&q=%E7%86%8A%E6%9C%AC"), { tab: "excluded", q: "熊本" });
	assert.deepEqual(readSearch("?tab=xxx"), { tab: "match", q: "" });
});

test("一覧の URL: 既定の値は載せない。読み直すと同じ状態", () => {
	assert.equal(searchHref({ tab: "match", q: "" }), "/search");
	assert.equal(searchHref({ tab: "match", q: "  " }), "/search");
	const s: SearchState = { tab: "undecided", q: "SusHi Tech" };
	assert.deepEqual(readSearch(searchHref(s).replace("/search", "")), s);
});

test("詳細から戻る: 制度を探す から来たら同じ一覧へ、ほかは おすすめの制度 へ", () => {
	const href = detailHref("soil-mufg", { tab: "excluded", q: "熊本" });
	assert.ok(href.startsWith("/programs/soil-mufg?from=search&"));
	const back = backTo(href.slice(href.indexOf("?")));
	assert.equal(back.label, "「制度を探す」に戻る");
	assert.deepEqual(readSearch(back.href.replace("/search", "")), { tab: "excluded", q: "熊本" });
	assert.deepEqual(backTo(detailHref("a", { tab: "match", q: "" }).slice(11)), { href: "/search", label: "「制度を探す」に戻る" });
	assert.deepEqual(backTo(""), { href: "/plan", label: "おすすめの制度に戻る" });
});
