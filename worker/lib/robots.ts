// robots.txt の読み取りと照合 (純粋関数)。RFC 9309 に沿う
export const USER_AGENT = "grants-app-reader/1.0";
const PRODUCT = "grants-app-reader";

export interface Rule {
	allow: boolean;
	/** 照合に使う形 (非 ASCII の文字を %XX にし、%XX の英字を大文字にそろえたもの) */
	pattern: string;
}

/** all=すべて読んでよい / unreachable=取れなかったので、すべて読まない / rules=規則に従う */
export type Robots = { kind: "all" } | { kind: "unreachable" } | { kind: "rules"; rules: Rule[] };

/** robots.txt を取りに行った結果から決める。4xx は「規則なし」、5xx と通信の失敗は「すべて読まない」(RFC 9309 2.3.1。断られたのではなく、サイトにつながらない) */
export function robotsFromFetch(status: number | null, body: string | null): Robots {
	if (status === null) return { kind: "unreachable" };
	if (status >= 200 && status < 300) return { kind: "rules", rules: parseRobots(body ?? "") };
	if (status >= 400 && status < 500) return { kind: "all" };
	return { kind: "unreachable" };
}

/** パスの書き方をそろえる。非 ASCII を UTF-8 の %XX に、既存の %xx を大文字に */
export function normalizePath(p: string): string {
	let out = "";
	for (const ch of p) {
		const code = ch.codePointAt(0) ?? 0;
		if (code > 0x7e || code < 0x21) {
			for (const b of new TextEncoder().encode(ch)) out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
		} else out += ch;
	}
	return out.replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
}

/** このクローラー (grants-app-reader) に当てはまる規則。名指しの組があればそれ、なければ * の組。同じ名前の組は合わせる */
export function parseRobots(text: string): Rule[] {
	interface Group {
		agents: string[];
		rules: Rule[];
	}
	const groups: Group[] = [];
	let cur: Group | null = null;
	let lastWasAgent = false;
	for (const raw of text.slice(0, 512_000).split(/\r\n|\r|\n/)) {
		const line = raw.replace(/#.*$/, "").trim();
		const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
		if (!m) continue;
		const key = (m[1] ?? "").toLowerCase();
		const value = (m[2] ?? "").trim();
		if (key === "user-agent") {
			if (!cur || !lastWasAgent) {
				cur = { agents: [], rules: [] };
				groups.push(cur);
			}
			cur.agents.push(value.toLowerCase());
			lastWasAgent = true;
			continue;
		}
		lastWasAgent = false;
		if (!cur) continue;
		if (key === "allow" || key === "disallow") {
			if (value === "") continue; // 空の Disallow は何も禁じない
			cur.rules.push({ allow: key === "allow", pattern: normalizePath(value) });
		}
	}
	const named = groups.filter((g) => g.agents.some((a) => a.split("/")[0]?.trim() === PRODUCT));
	const chosen = named.length > 0 ? named : groups.filter((g) => g.agents.includes("*"));
	return chosen.flatMap((g) => g.rules);
}

function toRegExp(pattern: string): RegExp {
	const anchored = pattern.endsWith("$");
	const body = (anchored ? pattern.slice(0, -1) : pattern)
		.split("*")
		.map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
		.join(".*");
	return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

/** パス (と ?以降) を読んでよいか。一番長く一致した規則に従い、同じ長さなら Allow を優先する。/robots.txt は常に読める */
export function robotsAllows(robots: Robots, pathAndQuery: string): boolean {
	if (robots.kind === "all") return true;
	if (robots.kind === "unreachable") return false;
	const path = normalizePath(pathAndQuery || "/");
	if (path === "/robots.txt") return true;
	let best: Rule | null = null;
	for (const r of robots.rules) {
		if (!toRegExp(r.pattern).test(path)) continue;
		if (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.allow && !best.allow)) best = r;
	}
	return best ? best.allow : true;
}
