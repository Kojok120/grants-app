// 最初のページのリンクから、団体の説明に近いページを選ぶ (純粋関数)
import { sameHost } from "./url.ts";

export interface RawLink {
	href: string;
	text: string;
}

/** 団体の説明に近いページ (概要・沿革・理念・代表のあいさつ・情報公開) */
const STRONG = ["概要", "会社案内", "団体について", "私たちについて", "わたしたちについて", "当会について", "法人について", "沿革", "歴史", "理念", "ミッション", "ビジョン", "あいさつ", "挨拶", "代表", "設立", "定款", "役員", "事業報告", "決算", "年次報告", "情報公開", "about", "company", "profile", "outline", "overview", "corporate", "organization", "organisation", "history", "mission", "vision", "philosophy", "greeting", "message", "annual", "report", "disclosure", "who-we-are", "whoweare"];
/** 事業・活動の説明 */
const MEDIUM = ["について", "事業", "活動", "取り組み", "取組", "とりくみ", "サービス", "支援", "実績", "プロジェクト", "business", "service", "project", "activity", "activities", "works", "program", "what-we-do"];
/** 中身の薄いページ・個人情報の入力 */
const NEGATIVE = ["プライバシー", "個人情報", "ポリシー", "規約", "問い合わせ", "問合せ", "お問合わせ", "ログイン", "カート", "ショップ", "サイトマップ", "privacy", "policy", "terms", "contact", "inquiry", "login", "signin", "signup", "register", "cart", "shop", "store", "sitemap", "/en/", "english", "/feed", "/wp-admin", "/wp-login", "/tag/", "/author/", "/search"];
/** 更新情報・寄付の案内・採用 (団体の説明は少ない) */
const WEAK = ["お知らせ", "ニュース", "ブログ", "新着", "news", "blog", "topics", "column", "採用", "recruit", "career", "寄付", "donate", "donation", "募金"];

/** 計測用のクエリ (ページの中身は変わらない) */
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|yclid|mc_[a-z]+|_ga|ref)$/i;

/** 計測用のクエリを外す */
export function stripTracking(u: URL): URL {
	const out = new URL(u.toString());
	for (const k of [...out.searchParams.keys()]) if (TRACKING.test(k)) out.searchParams.delete(k);
	out.hash = "";
	return out;
}

const SKIP_EXT = /\.(pdf|jpe?g|png|gif|svg|webp|avif|ico|bmp|zip|gz|docx?|xlsx?|pptx?|csv|mp[34]|mov|avi|wav|css|js|json|xml|txt|rss|atom)$/i;
const DATE_ARCHIVE = /\/(19|20)\d{2}\/\d{1,2}(\/|$)|\/page\/\d+/;

function decodePath(p: string): string {
	try {
		return decodeURIComponent(p);
	} catch {
		return p;
	}
}

/** 選ばないリンクの点数 */
export const EXCLUDED = -10;

/** リンクの点数。EXCLUDED なら選ばない (お知らせ・ブログなどは負の点で後回しにする) */
export function scoreLink(url: URL, text: string): number {
	// 点数はパスとリンクの文字だけで付ける (クエリの語では付けない)
	const hay = `${decodePath(url.pathname)} ${text}`.toLowerCase();
	if (NEGATIVE.some((w) => hay.includes(w) || url.search.toLowerCase().includes(w))) return EXCLUDED;
	let s = 0;
	if (STRONG.some((w) => hay.includes(w))) s += 10;
	if (MEDIUM.some((w) => hay.includes(w))) s += 6;
	if (WEAK.some((w) => hay.includes(w))) s -= 8;
	const depth = url.pathname.split("/").filter(Boolean).length;
	s -= Math.max(0, depth - 1);
	if (url.search !== "") s -= 2;
	return s;
}

/** 同じホストのリンクを点数の高い順に max 件。最初のページ自身・ファイル・日付のアーカイブ・問い合わせや個人情報のページは除く */
export function pickLinks(links: readonly RawLink[], base: URL, max: number): URL[] {
	const seen = new Set<string>([base.pathname + base.search]);
	const scored: { url: URL; score: number; order: number }[] = [];
	links.forEach((l, order) => {
		const href = l.href.trim();
		if (href === "" || /^(javascript|mailto|tel|data|sms):/i.test(href) || href.startsWith("#")) return;
		let u: URL;
		try {
			u = new URL(href, base);
		} catch {
			return;
		}
		if ((u.protocol !== "http:" && u.protocol !== "https:") || !sameHost(u, base)) return;
		u = stripTracking(u);
		const key = u.pathname + u.search;
		if (seen.has(key) || SKIP_EXT.test(u.pathname) || DATE_ARCHIVE.test(u.pathname)) return;
		seen.add(key);
		const score = scoreLink(u, l.text.replace(/\s+/g, " ").trim());
		if (score <= EXCLUDED) return;
		scored.push({ url: u, score, order });
	});
	return scored
		.sort((a, b) => b.score - a.score || a.url.pathname.length - b.url.pathname.length || a.order - b.order)
		.slice(0, max)
		.map((x) => x.url);
}
