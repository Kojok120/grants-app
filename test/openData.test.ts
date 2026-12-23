// サイトから配る制度のデータ (public/data/) が、アプリの programs.json とそろっているか
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { accountProblems, termsProblems } from "../scripts/check-publish.ts";
import { ProgramsFileSchema, type Program } from "../src/shared/programs.ts";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const { programs } = ProgramsFileSchema.parse(JSON.parse(read("src/data/programs.json")));
const STATE = { checked: "公式ページで確認", partial: "一部を公式ページで確認", unchecked: "公式ページで未確認", none: "公式ページに条件の記載なし" };

/** RFC 4180 の CSV を読む */
function parseCsv(text: string): string[][] {
	const rows: string[][] = [[]];
	for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|$)/g)) {
		rows.at(-1)?.push(quoted?.replaceAll('""', '"') ?? plain ?? "");
		if (end === "\r\n") rows.push([]);
		else if (end === "") break;
	}
	return rows.filter((r) => r.length > 1);
}

const csv = read("public/data/programs.csv");
const [head = [], ...body] = parseCsv(csv.replace(/^\uFEFF/, ""));
const rows = body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
const ld = JSON.parse(read("public/data/programs.jsonld")) as { "@context": Record<string, unknown>; "@graph": Record<string, unknown>[] };

/** 採択先の名前は載せず、公式ページのリンクだけを配る */
const RESULTS = "過去の採択先の公式ページ";
const KINDS = [["npo", "NPO法人"], ["nonprofit", "一般社団法人・一般財団法人"], ["voluntary", "任意団体"], ["individual", "個人"]] as const;
const CAN = { yes: "できる", no: "できない", with_partner: "ほかの団体と組めばできる", unknown: "確認できていない" };
const TERMS = ["会社の応募", ...KINDS.map(([, n]) => `${n}の応募`), ...KINDS.map(([, n]) => `${n}に加わる条件`), "対象の地域", "設立からの年数の上限", "設立からの年数の下限", "活動実績の年数の下限", "従業員数の下限", "活動人数の下限", "出資を受けていること", "共同応募", "英語", "支払い"];

/** 締切の欄と区分の欄。区分は画面と同じ言葉 (見込みは「目安」)。日が公表されていない締切は年と月だけにし、区分に時期を書く */
function deadlineOf(p: Program): [string, string] {
	if (p.closes === null) return ["", p.dateBasis === "通年" ? "通年" : "未定"];
	const name = p.dateBasis === "見込み" ? "目安" : p.dateBasis;
	return p.closesPart === null ? [p.closes, name] : [p.closes.slice(0, 7), `${name}（${Number(p.closes.slice(5, 7))}月${p.closesPart}）`];
}

test("CSV は、programs.json と同じ制度・同じ順で、名前・公式ページ・締切・確認の状況がそろっている", () => {
	assert.equal(csv.charCodeAt(0), 0xfeff, "Excel で文字化けしないように BOM を付ける");
	assert.ok(body.every((r) => r.length === head.length));
	assert.deepEqual(
		rows.map((r) => [r.id, r.制度名, r.公式ページ, r.締切, r.締切の区分, r.確認の状態, r.確認日, r.公式ページで確認できていない条件, r.確認した文書]),
		programs.map((p) => [p.id, p.name, p.url, ...deadlineOf(p), STATE[p.check.state], p.check.on ?? "", p.check.unchecked.join("・"), p.check.sources.join(" ")]),
	);
});

test("JSON-LD は、programs.json と同じ制度・同じ順で、名前・公式ページ・締切・確認の状況がそろっている", () => {
	assert.deepEqual(
		ld["@graph"].map((g) => [g["@id"], g.name, g.url, g["条件:締切"] ?? "", g["条件:締切の区分"], g["条件:確認の状態"], g["条件:確認日"] ?? null, g.isBasedOn ?? []]),
		programs.map((p) => [`urn:grant:${p.id}`, p.name, p.url, ...deadlineOf(p), STATE[p.check.state], p.check.on, p.check.sources]),
	);
});

test("CSV と JSON-LD の団体の種類ごとの応募可否と加わる条件は、programs.json と同じ", () => {
	for (const [i, p] of programs.entries()) {
		for (const [k, name] of KINDS) {
			assert.equal(rows[i]?.[`${name}の応募`], CAN[p.terms[k]], `${p.id} ${name}`);
			assert.equal(rows[i]?.[`${name}に加わる条件`], p.terms.limits[k] ?? "", `${p.id} ${name}`);
			assert.equal(ld["@graph"][i]?.[`条件:${name}の応募`], CAN[p.terms[k]], `${p.id} ${name}`);
			assert.equal(ld["@graph"][i]?.[`条件:${name}に加わる条件`], p.terms.limits[k], `${p.id} ${name}`);
		}
	}
});

test("過去の採択先の公式ページは、programs.json と同じリンク。JSON-LD ではリンクとして読まれる", () => {
	const urls = programs.map((p) => p.resultPages.map((x) => x.url));
	assert.deepEqual(rows.map((r) => r[RESULTS]), urls.map((u) => u.join(" ")));
	assert.deepEqual(ld["@graph"].map((g) => g[RESULTS] ?? []), urls);
	assert.deepEqual(ld["@context"][RESULTS], { "@id": `${String(ld["@context"].条件)}${RESULTS}`, "@type": "@id" });
});

test("JSON-LD の公式ページと確認した文書は、文字列でなくリンクとして読まれる", () => {
	for (const k of ["url", "isBasedOn"]) assert.deepEqual(ld["@context"][k], { "@id": `https://schema.org/${k}`, "@type": "@id" }, k);
});

test("配るのは決めた項目だけ (要項の原文・採択先・個人名の欄が混じらない)", () => {
	assert.deepEqual(head, ["id", "制度名", "実施者", "種類", "締切", "締切の区分", ...TERMS, "公式ページ", "確認の状態", "公式ページで確認できていない条件", "確認したページ", "確認日", "確認した文書", RESULTS]);
	const allowed = new Set(["@id", "@type", "name", "funder", "url", "isBasedOn", RESULTS, ...["締切", "締切の区分", ...TERMS, "確認の状態", "確認したページ", "確認日"].map((k) => `条件:${k}`)]);
	assert.deepEqual([...new Set(ld["@graph"].flatMap((g) => Object.keys(g)))].filter((k) => !allowed.has(k)), []);
	assert.deepEqual(Object.keys(ld["@context"]), ["@vocab", "条件", "url", "isBasedOn", RESULTS]);
	for (const g of ld["@graph"]) assert.deepEqual(Object.keys(g.funder as object), ["@type", "name"]);
});

test("条件の語彙の URL が仮のまま・壊れた形なら、反映の前の確認が止める", () => {
	const of = (ns: unknown) => termsProblems({ "@context": { 条件: ns } }).length;
	for (const ng of ["https://example.org/grant-terms#", "https://www.example.com/a#", "http://grants.workers.dev/terms#", "https://grants.workers.dev/terms", "terms#", undefined]) assert.equal(of(ng), 1, String(ng));
	assert.equal(of("https://grants-app.workers.dev/terms#"), 0);
	assert.equal(termsProblems({}).length, 1);
});

test("反映先のアカウントが未設定・空・ID の形でないなら、反映の前の確認が止める", () => {
	for (const ng of [undefined, "", "my-account", "0123456789ABCDEF0123456789ABCDEF"]) assert.equal(accountProblems(ng).length, 1, String(ng));
	assert.deepEqual(accountProblems("0123456789abcdef0123456789abcdef"), []);
});
