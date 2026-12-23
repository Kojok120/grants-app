// 団体のホームページを読む。最初のページと、同じホストのリンクのうち団体の説明に近いページを最大 HP_MAX_PAGES ページ。
// robots.txt を守り (User-Agent は grants-app-reader/1.0)、リダイレクト先も URL の検査を通す。本文は HTMLRewriter で文字だけにする
import { HP_MAX_PAGES } from "../src/shared/api.ts";
import type { Page } from "./lib/hp.ts";
import { pickLinks, stripTracking, type RawLink } from "./lib/links.ts";
import { USER_AGENT, robotsAllows, robotsFromFetch, type Robots } from "./lib/robots.ts";
import { clip, decodeEntities, dropRepeatedLines, sniffCharset, tidyText } from "./lib/text.ts";
import { checkPublicUrl, sameHost } from "./lib/url.ts";

/** 1 ページの本文の上限 (文字) と、全ページの合計の上限 */
export const PAGE_CHARS = 8_000;
export const TOTAL_CHARS = 40_000;
const MAX_HTML_BYTES = 2_000_000;
const MAX_ROBOTS_BYTES = 512_000;
const TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;
/** 1 回の読み取りで外に出す要求の数の上限 (robots.txt とリダイレクトを含む) */
const MAX_FETCHES = 30;
const PARALLEL = 4;

export type CrawlErrorCode = "invalid_url" | "fetch_failed" | "robots_disallowed" | "no_text";

export class CrawlError extends Error {
	readonly code: CrawlErrorCode;
	constructor(code: CrawlErrorCode, message: string) {
		super(message);
		this.name = "CrawlError";
		this.code = code;
	}
}

interface Session {
	fetches: number;
	robots: Map<string, Promise<Robots>>;
}

/** 本文を maxBytes まで読む (それより大きいページは先頭だけを使う) */
async function readLimited(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<Uint8Array> {
	if (!body) return new Uint8Array();
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	while (size < maxBytes) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		size += value.byteLength;
	}
	await reader.cancel().catch(() => undefined);
	const out = new Uint8Array(Math.min(size, maxBytes));
	let at = 0;
	for (const c of chunks) {
		const part = c.subarray(0, Math.min(c.byteLength, out.byteLength - at));
		out.set(part, at);
		at += part.byteLength;
		if (at >= out.byteLength) break;
	}
	return out;
}

async function get(s: Session, url: URL, accept: string): Promise<Response> {
	if (s.fetches >= MAX_FETCHES) throw new CrawlError("fetch_failed", "要求の数の上限");
	s.fetches++;
	return fetch(url.toString(), {
		redirect: "manual",
		headers: { "user-agent": USER_AGENT, accept, "accept-language": "ja,en;q=0.5" },
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
}

function robotsFor(s: Session, url: URL): Promise<Robots> {
	const key = url.origin;
	const cached = s.robots.get(key);
	if (cached) return cached;
	const p = (async (): Promise<Robots> => {
		let target = new URL("/robots.txt", url);
		try {
			for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
				const r = await get(s, target, "text/plain,*/*;q=0.5");
				if (r.status >= 300 && r.status < 400) {
					await r.body?.cancel();
					const loc = r.headers.get("location");
					const next = loc ? checkPublicUrl(new URL(loc, target).toString()) : null;
					if (!next?.ok) return robotsFromFetch(404, null);
					target = next.url;
					continue;
				}
				const body = r.ok ? new TextDecoder().decode(await readLimited(r.body, MAX_ROBOTS_BYTES)) : (await r.body?.cancel(), null);
				return robotsFromFetch(r.status, body);
			}
			return robotsFromFetch(404, null);
		} catch (e) {
			if (e instanceof CrawlError) throw e;
			return robotsFromFetch(null, null);
		}
	})();
	s.robots.set(key, p);
	return p;
}

function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
	const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
	const charset = sniffCharset(contentType, head);
	try {
		return new TextDecoder(charset).decode(bytes);
	} catch {
		return new TextDecoder("utf-8").decode(bytes);
	}
}

/** 本文の文字・題・リンクを取り出す (script・style などの中身は除く) */
async function extract(html: string): Promise<{ title: string; text: string; links: RawLink[] }> {
	const parts: string[] = [];
	const links: RawLink[] = [];
	let title = "";
	let skip = 0;
	let link: RawLink | null = null;
	const res = new HTMLRewriter()
		.on("script, style, noscript, noframes, template, svg, iframe, object, select", {
			element(el) {
				try {
					el.onEndTag(() => {
						skip = Math.max(0, skip - 1);
					});
					skip++;
				} catch {
					// 終了タグの無い書き方 (<svg/> など) は中身も無い
				}
			},
		})
		.on("p, div, li, dt, dd, tr, td, th, h1, h2, h3, h4, h5, h6, br, section, article, header, footer, nav, aside, main, table, ul, ol, dl, address, blockquote, pre, figcaption, caption, hr, form, label", {
			element() {
				parts.push("\n");
			},
		})
		.on("title", {
			text(t) {
				title += t.text;
			},
		})
		.on("a[href]", {
			element(el) {
				const current: RawLink = { href: decodeEntities(el.getAttribute("href") ?? ""), text: "" };
				links.push(current);
				link = current;
				try {
					el.onEndTag(() => {
						link = null;
					});
				} catch {
					link = null;
				}
			},
			text(t) {
				if (link) link.text += decodeEntities(t.text);
			},
		})
		.on("frame[src]", {
			// フレームで組んだ古いサイトは、フレームの中身のページを辿る
			element(el) {
				links.push({ href: decodeEntities(el.getAttribute("src") ?? ""), text: "" });
			},
		})
		.onDocument({
			text(t) {
				if (skip === 0) parts.push(t.text);
			},
		})
		.transform(new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }));
	await res.arrayBuffer();
	return { title: tidyText(decodeEntities(title)).replace(/\n/g, " "), text: tidyText(decodeEntities(parts.join(""))), links };
}

/** 1 ページ読む。リダイレクトは自分でたどり、行き先ごとに URL の検査と robots.txt を通す */
async function fetchPage(s: Session, start: URL, base: URL | null): Promise<{ url: URL; title: string; text: string; links: RawLink[] } | { error: CrawlErrorCode; detail: string }> {
	let url = start;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		if (base && !sameHost(url, base)) return { error: "fetch_failed", detail: "別のホストへのリダイレクト" };
		const robots = await robotsFor(s, url);
		// ドメインの間違いやサーバーの停止を「断られた」と伝えない
		if (robots.kind === "unreachable") return { error: "fetch_failed", detail: "robots.txt を取れない" };
		if (!robotsAllows(robots, url.pathname + url.search)) return { error: "robots_disallowed", detail: url.toString() };
		let r: Response;
		try {
			r = await get(s, url, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1");
		} catch (e) {
			if (e instanceof CrawlError) throw e;
			return { error: "fetch_failed", detail: e instanceof Error ? e.name : "fetch" };
		}
		if (r.status >= 300 && r.status < 400) {
			await r.body?.cancel();
			const loc = r.headers.get("location");
			if (!loc) return { error: "fetch_failed", detail: `HTTP ${r.status}` };
			const next = checkPublicUrl(new URL(loc, url).toString());
			if (!next.ok) return { error: "fetch_failed", detail: `リダイレクト先が使えない (${next.reason})` };
			url = next.url;
			continue;
		}
		if (!r.ok) {
			await r.body?.cancel();
			return { error: "fetch_failed", detail: `HTTP ${r.status}` };
		}
		const type = r.headers.get("content-type");
		if (type && !/text\/html|application\/xhtml\+xml/i.test(type)) {
			await r.body?.cancel();
			return { error: "fetch_failed", detail: "HTML ではない" };
		}
		const html = decodeHtml(await readLimited(r.body, MAX_HTML_BYTES), type);
		return { url, ...(await extract(html)) };
	}
	return { error: "fetch_failed", detail: "リダイレクトが多い" };
}

const LIMIT_HIT: { error: CrawlErrorCode; detail: string } = { error: "fetch_failed", detail: "要求の数の上限" };

export interface CrawlOptions {
	/**
	 * ページを 1 つ取りに行き終えるたびに呼ぶ (読めなかったページも数える)。total は最初のページを読むまで null。
	 * read はそれまでに読めたページ (本文のあるもの。最初のページ、続いて読む予定の順)
	 */
	onPage?: (done: number, total: number | null, read: { url: string; title: string }[]) => void;
	/** 利用者が接続を切ったら、残りのページを取りに行かない */
	signal?: AbortSignal;
}

/** ホームページを読む。最初のページが読めなければ CrawlError */
export async function crawl(input: string, opts: CrawlOptions = {}): Promise<Page[]> {
	const checked = checkPublicUrl(input);
	if (!checked.ok) throw new CrawlError("invalid_url", checked.reason);
	const s: Session = { fetches: 0, robots: new Map() };
	const stopIfGone = (): void => {
		if (opts.signal?.aborted) throw new CrawlError("fetch_failed", "接続が切れたので中止");
	};
	opts.onPage?.(0, null, []);
	const first = await fetchPage(s, stripTracking(checked.url), null);
	if ("error" in first) throw new CrawlError(first.error, first.detail);
	const targets = pickLinks(first.links, first.url, HP_MAX_PAGES - 1);
	const planned = 1 + targets.length;
	let done = 1;
	// 読めたページ (読む予定の順。読めなかったページは空き)
	type Read = { url: string; title: string };
	const read: (Read | undefined)[] = [];
	const shown = (p: { url: URL; title: string; text: string }): Read | null => (p.text === "" ? null : { url: p.url.toString(), title: clip(p.title, 200) });
	const listed = (): Read[] => [shown(first), ...read].filter((x): x is Read => x !== null && x !== undefined);
	opts.onPage?.(done, planned, listed());
	const rest: { url: URL; title: string; text: string; links: RawLink[] }[] = [];
	for (let i = 0; i < targets.length; i += PARALLEL) {
		stopIfGone();
		const batch = await Promise.all(
			targets.slice(i, i + PARALLEL).map(async (u, k) => {
				let page: Awaited<ReturnType<typeof fetchPage>>;
				try {
					page = await fetchPage(s, u, first.url);
				} catch {
					page = LIMIT_HIT;
				}
				done++;
				const ok = "error" in page ? null : shown(page);
				if (ok) read[i + k] = ok;
				opts.onPage?.(done, planned, listed());
				return page;
			}),
		);
		for (const p of batch) if (!("error" in p) && p.text !== "") rest.push(p);
	}
	stopIfGone();
	const all = [first, ...rest];
	const linkTexts = new Set(all.flatMap((p) => p.links.map((l) => tidyText(l.text)).filter((t) => t !== "" && !t.includes("\n"))));
	const texts = dropRepeatedLines(
		all.map((p) => p.text),
		linkTexts,
	);
	const pages: Page[] = [];
	let total = 0;
	all.forEach((p, i) => {
		const text = clip(texts[i] ?? "", Math.min(PAGE_CHARS, TOTAL_CHARS - total));
		if (text === "") return;
		total += text.length;
		pages.push({ url: p.url.toString(), title: clip(p.title, 200), text });
	});
	if (pages.length === 0) throw new CrawlError("no_text", "本文が無い");
	console.log(JSON.stringify({ event: "crawled", pages: pages.length, chars: total, fetches: s.fetches }));
	return pages;
}
