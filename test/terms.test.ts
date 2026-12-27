import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "../src/client/router.ts";
import { CAN, CHECKED, DEADLINES, KINDS, PAGES, PAY, readTerm, TERM_GROUPS, TERM_NAMES, TERMS_URL } from "../src/shared/terms.ts";
import { parseCsv } from "./csv.ts";

const read = (path: string): string => readFileSync(new URL(`../public/data/${path}`, import.meta.url), "utf8");
const [head = [], ...body] = parseCsv(read("programs.csv").replace(/^\uFEFF/, ""));
const column = (name: string): string[] => {
	const i = head.indexOf(name);
	assert.notEqual(i, -1, `CSV に「${name}」が無い`);
	return body.map((r) => r[i] ?? "");
};
const ld = JSON.parse(read("programs.jsonld")) as { "@context": Record<string, unknown>; "@graph": Record<string, unknown>[] };

/** 値の一覧が画面にある項目。CSV では、条件が無い・読み取れないときに空になるものがある */
const VALUES: Record<string, readonly string[]> = {
	...Object.fromEntries(["会社", "NPO法人", "一般社団法人・一般財団法人", "任意団体", "個人"].map((n) => [`${n}の応募`, CAN])),
	支払い: ["", ...PAY],
	出資を受けていること: ["", "必要"],
	共同応募: ["", "必要"],
	英語: ["", "必要"],
	確認の状態: CHECKED,
	確認したページ: PAGES,
	種類: Object.keys(KINDS),
};
/** 時期が付くのは「予定」だけ */
const isDeadline = (v: string): boolean => Object.hasOwn(DEADLINES, v) || /^予定（[^（）]+）$/.test(v);

test("CSV の列は、1 つ残らず /terms の画面にある。画面にだけある項目も無い", () => {
	assert.ok(body.length > 0);
	assert.deepEqual([...TERM_NAMES].sort(), [...head].sort());
	assert.equal(new Set(TERM_NAMES).size, TERM_NAMES.length, "同じ名前の行き先が 2 つある");
});

test("JSON-LD の独自の項目の URL は、1 つ残らず /terms の画面の行を開く", () => {
	assert.equal(ld["@context"].条件, TERMS_URL);
	assert.deepEqual(parse(new URL(TERMS_URL).pathname), { name: "terms" });
	const own = TERM_GROUPS.flatMap((g) => g.rows.flatMap((r) => r.names));
	const defined = Object.values(ld["@context"]).map((v) => (typeof v === "object" && v !== null && "@id" in v ? String(v["@id"]) : String(v)));
	const urls = new Set([
		...ld["@graph"].flatMap((g) => Object.keys(g)).filter((k) => k.startsWith("条件:")).map((k) => TERMS_URL + k.slice("条件:".length)),
		...defined.filter((u) => u.startsWith(TERMS_URL) && u !== TERMS_URL),
	]);
	assert.ok(urls.size > 1);
	assert.ok(urls.has(`${TERMS_URL}過去の採択先の公式ページ`));
	for (const u of urls) assert.ok(own.includes(readTerm(new URL(u).hash) ?? ""), u);
	// schema.org の語彙でも、条件: でもない項目が増えていないか
	const known = new Set(["@id", "@type", "name", "funder", "url", "isBasedOn", "過去の採択先の公式ページ"]);
	assert.deepEqual([...new Set(ld["@graph"].flatMap((g) => Object.keys(g)))].filter((k) => !known.has(k) && !k.startsWith("条件:")), []);
});

test("データの値は、/terms の画面に書いた値の一覧にあるものだけ", () => {
	for (const [name, values] of Object.entries(VALUES)) {
		assert.deepEqual([...new Set(column(name))].filter((v) => !values.includes(v)), [], `CSV ${name}`);
		assert.deepEqual([...new Set(ld["@graph"].map((g) => g[`条件:${name}`] ?? ""))].filter((v) => v !== "" && !values.includes(String(v))), [], `JSON-LD ${name}`);
	}
	assert.deepEqual([...new Set(column("締切の区分"))].filter((v) => !isDeadline(v)), []);
	assert.deepEqual([...new Set(ld["@graph"].map((g) => String(g["条件:締切の区分"])))].filter((v) => !isDeadline(v)), []);
	for (const ng of ["", "見込み", "目安（1月下旬）", "予定（）"]) assert.ok(!isDeadline(ng), ng);
});

test("空になる場合の説明どおり: 締切は通年と未定だけ、確認日は公式ページを取得できなかった制度だけが空", () => {
	const [kind, page, on] = [column("締切の区分"), column("確認したページ"), column("確認日")];
	column("締切").forEach((v, i) => assert.equal(v === "", ["通年", "未定"].includes(kind[i] ?? ""), `${i + 1} 件目の締切`));
	on.forEach((v, i) => assert.equal(v === "", page[i] === "取得できず", `${i + 1} 件目の確認日`));
});

test("URL の # の読み取り: 日本語のままでも %E3… の形でも、同じ項目を開く", () => {
	for (const n of TERM_NAMES) {
		assert.equal(readTerm(`#${n}`), n);
		assert.equal(readTerm(`#${encodeURIComponent(n)}`), n);
		assert.equal(readTerm(new URL(TERMS_URL + n).hash), n);
	}
	assert.equal(readTerm("#%e7%b7%a0%e5%88%87"), "締切", "小文字の %表記");
});

test("URL の # の読み取り: 無い名前・壊れた % ・空は、どの項目も開かない", () => {
	for (const h of ["", "#", "#無い項目", "#締切の", "#%", "#%E3%81", "#締切%", "#%25E7%25B7%25A0", "#constructor", "##締切"]) assert.equal(readTerm(h), null, h);
});
