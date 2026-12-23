import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { collectLicenses, licenseText } from "../scripts/licenses.ts";

const json = (path: string) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8")) as { version: string; dependencies: Record<string, string> };

test("使っているソフトウェア全部のライセンス文を、node_modules の版と一緒に集める", () => {
	const entries = collectLicenses();
	const versionOf = (name: string) => entries.find((e) => e.name === name)?.version;
	for (const name of Object.keys(json("package.json").dependencies)) assert.equal(versionOf(name), json(`node_modules/${name}/package.json`).version, name);
	// SDK が頼り、サーバーのファイルに入るもの
	for (const name of ["standardwebhooks", "@stablelib/base64", "fast-sha256", "@opentelemetry/api"]) assert.ok(versionOf(name), name);
	assert.equal(new Set(entries.map((e) => `${e.name} ${e.version}`)).size, entries.length);
	for (const e of entries) assert.ok(e.version && e.license && e.texts.every((t) => t.length > 20), e.name);
});

test("配るテキストに、ライセンスの本文と書体のライセンスが入っている", () => {
	const text = licenseText(collectLicenses());
	for (const s of ["Jason Miller", "Colin McDonnell", "Arjun Barrett", "Adobe Systems Incorporated", "Denis Pushkarev", "Apache License", "SIL Open Font License 1.1", "IBM Plex Sans JP", "BIZ UDPMincho"]) assert.ok(text.includes(s), s);
	assert.ok(!text.includes("Licenses of bundled dependencies"));
});
