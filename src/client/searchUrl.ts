// 制度を探す の状態 (選んだまとまり・検索語) を URL に載せる。詳細から戻ったときに同じ一覧に戻すため
import type { Status } from "../shared/gate.ts";

export type Tab = Status | "all";
export const TABS: readonly Tab[] = ["match", "undecided", "advance", "excluded", "all"];
const isTab = (s: string | null): s is Tab => TABS.some((t) => t === s);

export interface SearchState {
	tab: Tab;
	q: string;
}

export function readSearch(search: string): SearchState {
	const u = new URLSearchParams(search);
	const tab = u.get("tab");
	return { tab: isTab(tab) ? tab : "match", q: u.get("q") ?? "" };
}

function params(s: SearchState): [string, string][] {
	const p: [string, string][] = [];
	if (s.tab !== "match") p.push(["tab", s.tab]);
	if (s.q.trim() !== "") p.push(["q", s.q]);
	return p;
}

export function searchHref(s: SearchState): string {
	const q = new URLSearchParams(params(s)).toString();
	return q ? `/search?${q}` : "/search";
}

/** 一覧から開く詳細の URL。戻り先の一覧の状態を持たせる */
export function detailHref(id: string, s: SearchState): string {
	return `/programs/${encodeURIComponent(id)}?${new URLSearchParams([["from", "search"], ...params(s)])}`;
}

/** 詳細の画面の「戻る」リンク。制度を探す から来たらそこへ、ほかは おすすめの制度 へ */
export function backTo(search: string): { href: string; label: string } {
	if (new URLSearchParams(search).get("from") === "search") return { href: searchHref(readSearch(search)), label: "「制度を探す」に戻る" };
	return { href: "/plan", label: "おすすめの制度に戻る" };
}
