// 反映の前の確認。反映先のアカウントが未設定のとき、仮の値のまま公開しようとしたときに止める。pnpm run deploy が先に走らせる
// --trial (pnpm run deploy:trial) は、作者が workers.dev で試すあいだだけ使う。仮の値は知らせるだけで止めない (アカウントの未設定は止める)
// --account は、アカウントだけを確かめる (scripts/put-winners.sh --remote が使う)
import { readFileSync } from "node:fs";

/** 配る JSON-LD (public/data/programs.jsonld) の、公開してはいけない所。無ければ空 */
export function termsProblems(ld: { "@context"?: Record<string, unknown> }): string[] {
	const ns = ld["@context"]?.["条件"];
	const url = typeof ns === "string" ? URL.parse(ns) : null;
	const fix = "programs.jsonld は手で直さず、書き出すスクリプトの語彙の URL を直して、書き出し直してください";
	if (!url || url.protocol !== "https:") return [`programs.jsonld の条件の語彙が https の URL ではありません (${String(ns)})。${fix}`];
	if (/(^|\.)(example(\.(org|com|net))?|test|invalid|localhost)$/.test(url.hostname)) return [`programs.jsonld の条件の語彙が仮の URL (${url.href}) のままです。${fix}`];
	// # か / で終わらないと、「条件:」を接頭辞として読めない (JSON-LD 1.1 の 4.1.5)
	if (!/[#/]$/.test(url.href)) return [`programs.jsonld の条件の語彙が # か / で終わっていません (${url.href})。${fix}`];
	return [];
}

/** 反映先の Cloudflare アカウント (CLOUDFLARE_ACCOUNT_ID) の問題。無ければ空。未設定だと、cf はトークンから見えるアカウントを自分で選ぶ */
export function accountProblems(id: string | undefined): string[] {
	const fix = "反映先の Cloudflare アカウントの ID を、環境変数か .env.local に CLOUDFLARE_ACCOUNT_ID=… の形で書いてください";
	if (!id) return [`CLOUDFLARE_ACCOUNT_ID が未設定です (このまま反映すると、別のアカウントに出ることがあります)。${fix}`];
	if (!/^[0-9a-f]{32}$/.test(id)) return [`CLOUDFLARE_ACCOUNT_ID がアカウントの ID の形 (16 進数の 32 文字) ではありません。${fix}`];
	return [];
}

if (import.meta.main) {
	const account = accountProblems(process.env.CLOUDFLARE_ACCOUNT_ID);
	for (const p of account) console.error(`反映できません: ${p}`);
	if (account.length > 0) process.exit(1);
	if (process.argv.includes("--account")) process.exit(0);

	const problems = termsProblems(JSON.parse(readFileSync(new URL("../public/data/programs.jsonld", import.meta.url), "utf8")));
	const trial = process.argv.includes("--trial");
	for (const p of problems) console.error(`${trial ? "試用のため続けます (公開はできません)" : "公開できません"}: ${p}`);
	if (problems.length > 0 && !trial) process.exit(1);
}
