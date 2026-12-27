// History API だけの小さな切り替え。パスは parse の画面だけ
import { useEffect, useState } from "preact/hooks";

export type Route =
	| { name: "main" }
	| { name: "profile" }
	| { name: "plan" }
	| { name: "search" }
	| { name: "detail"; id: string }
	| { name: "schedule" }
	| { name: "draft"; id: string }
	| { name: "about" }
	| { name: "terms" }
	| { name: "notFound" };

export function parse(path: string): Route {
	const p = path.replace(/\/+$/, "") || "/";
	if (p === "/") return { name: "main" };
	if (p === "/profile") return { name: "profile" };
	if (p === "/plan") return { name: "plan" };
	if (p === "/search") return { name: "search" };
	if (p === "/schedule") return { name: "schedule" };
	if (p === "/about") return { name: "about" };
	if (p === "/terms") return { name: "terms" };
	const d = /^\/programs\/([\w-]+)$/.exec(p);
	if (d?.[1]) return { name: "detail", id: d[1] };
	const w = /^\/programs\/([\w-]+)\/draft$/.exec(p);
	if (w?.[1]) return { name: "draft", id: w[1] };
	return { name: "notFound" };
}

export function href(r: Route): string {
	switch (r.name) {
		case "main":
			return "/";
		case "detail":
			return `/programs/${r.id}`;
		case "draft":
			return `/programs/${r.id}/draft`;
		case "notFound":
			return "/";
		default:
			return `/${r.name}`;
	}
}

export function navigate(to: string): void {
	history.pushState(null, "", to);
	dispatchEvent(new PopStateEvent("popstate"));
	scrollTo(0, 0);
}

/** 同じタブで開くクリックか (新しいタブやウィンドウで開く操作でない) */
export const isPlainClick = (e: MouseEvent): boolean => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** <a href> の左クリックを横取りして画面の中で切り替える */
export function onLinkClick(e: MouseEvent): void {
	if (e.defaultPrevented || !isPlainClick(e)) return;
	const a = e.target instanceof Element ? e.target.closest("a") : null;
	if (!a || a.target || a.hasAttribute("download")) return;
	const u = new URL(a.href, location.href);
	if (u.origin !== location.origin || u.pathname.startsWith("/api/") || u.pathname.startsWith("/data/")) return;
	e.preventDefault();
	navigate(u.pathname + u.search + u.hash);
}

export function useRoute(): Route {
	const [r, set] = useState(() => parse(location.pathname));
	useEffect(() => {
		const f = () => set(parse(location.pathname));
		addEventListener("popstate", f);
		return () => removeEventListener("popstate", f);
	}, []);
	return r;
}
