import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SITE_LINKS } from "../src/client/siteLinks.ts";
import { dataSummary } from "../src/shared/about.ts";
import { deadlineView } from "../src/shared/catalog.ts";
import { ProgramsFileSchema, type Program } from "../src/shared/programs.ts";

const p = (state: Program["check"]["state"], dateBasis: Program["dateBasis"], closes: string | null = "2027-02-26") => ({ closes, check: { state, unchecked: [], page: "", on: null, sources: [] }, dateBasis });

test("件数は、照合の状況ごと・見込みの締切を数え、時点は書き出した日を出す", () => {
	assert.deepEqual(dataSummary([p("checked", "見込み"), p("checked", "確定"), p("partial", "見込み"), p("none", "通年", null)], "2027-01-04"), {
		asOf: "2027年1月4日",
		total: 4,
		checks: { checked: 2, partial: 1, unchecked: 0, none: 1 },
		estimated: 2,
	});
});

test("日付が空の見込みは、見込みの締切の件数に入れない", () => {
	assert.equal(dataSummary([p("checked", "見込み"), p("checked", "見込み", null)], "2027-01-04").estimated, 1);
});

test("今のデータでも、照合の状況の件数を足すと制度の数になる", () => {
	const file = ProgramsFileSchema.parse(JSON.parse(readFileSync(new URL("../src/data/programs.json", import.meta.url), "utf8")));
	const d = dataSummary(file.programs, file.version);
	assert.equal(d.total, file.programs.length);
	assert.equal(Object.values(d.checks).reduce((a, b) => a + b, 0), d.total);
	// 画面で「目安」と出る締切の数と同じ
	assert.equal(d.estimated, file.programs.filter((x) => deadlineView(x, file.version, true).estimated).length);
	assert.match(d.asOf, /^\d{4}年\d{1,2}月\d{1,2}日$/);
});

test("公開の段取りで決まるリンクは、https の URL か、まだ無い (null)", () => {
	for (const [name, url] of Object.entries(SITE_LINKS)) assert.ok(url === null || URL.parse(url)?.protocol === "https:", name);
});
