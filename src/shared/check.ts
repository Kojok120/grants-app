// 応募の条件を公式ページで確認できているか (programs.json の check) を、条件ごとに読む純粋関数
import type { Condition, TermKey, Terms } from "./gate.ts";
import { formatPartDay, isClosed } from "./catalog.ts";
import type { Program } from "./programs.ts";

/** check.unchecked に入る条件の名前。データを書き出すスクリプトと同じ言葉にそろえる */
export const TERM_LABELS: Record<TermKey, string> = {
	company: "会社の応募",
	npo: "NPO法人の応募",
	nonprofit: "一般社団法人・一般財団法人の応募",
	voluntary: "任意団体の応募",
	individual: "個人の応募",
	prefs: "対象の地域",
	max_age_years: "設立からの年数の上限",
	min_age_years: "設立からの年数の下限",
	min_track_years: "活動実績の年数の下限",
	min_employees: "従業員数の下限",
	min_members: "活動人数の下限",
	needs_equity: "出資を受けていること",
	needs_partner: "共同応募",
	english: "英語",
	pay: "支払い",
};

/** その項目が要項に書かれているか (既定の値のままなら、記載がない) */
export function isStated(t: Terms, k: TermKey): boolean {
	switch (k) {
		case "company":
		case "npo":
		case "nonprofit":
		case "voluntary":
		case "individual":
			return t[k] !== "unknown";
		case "prefs":
			return t.prefs.length > 0;
		case "max_age_years":
			return t.max_age_years !== null;
		case "min_age_years":
		case "min_track_years":
		case "min_employees":
		case "min_members":
			return Boolean(t[k]);
		case "needs_equity":
		case "needs_partner":
		case "english":
			return t[k];
		case "pay":
			return t.pay !== "unknown";
	}
}

/** checked=公式ページで確認済み / unchecked=公式ページに記載が見つかっていない / absent=要項に記載がない / unknown=調べていない (データに無い種類の団体が応募できるか) */
export type CheckState = "checked" | "unchecked" | "absent" | "unknown";

/** 団体の種類ごとの応募可否。公式の文書に記載があるものだけが入っている (無ければ unknown) ので、check.unchecked には載らない */
const isApplicantTerm = (k: TermKey): boolean => k === "npo" || k === "nonprofit" || k === "voluntary" || k === "individual";

export function checkOf(c: Pick<Condition, "terms">, t: Terms, check: Program["check"]): CheckState {
	if (c.terms.length === 0) return "unknown";
	if (!c.terms.some((k) => isStated(t, k))) return "absent";
	if (c.terms.every(isApplicantTerm)) return "checked";
	if (c.terms.some((k) => check.unchecked.includes(TERM_LABELS[k]))) return "unchecked";
	return check.state === "checked" || check.state === "partial" ? "checked" : "unchecked";
}

/** check.page の値のうち、画面の書き方を変えるもの */
const PAGE = { current: "今回の募集", past: "過去の募集", general: "制度の説明", unrelated: "募集の記載なし", notFetched: "取得できず" };

/** 条件ごとの確認の状態の文。過去の募集で確かめたものは、今回の条件と受け取られないように書く */
export function checkLabel(s: CheckState, page: string): string {
	switch (s) {
		case "checked":
			return page === PAGE.past ? "過去の募集で確認済み" : "確認済み";
		case "unchecked":
			// ページを取得できていないのに「記載が見つかっていない」とは書けない
			return page === PAGE.notFetched ? "未確認" : "記載が見つかっていない";
		case "absent":
			return "記載がない";
		case "unknown":
			return "未確認";
	}
}

/** どの募集で条件を確かめたか */
export function roundText(p: Pick<Program, "closes" | "check"> & Partial<Pick<Program, "closesPart">>, todayIso: string): string {
	switch (p.check.page) {
		case PAGE.current:
			return p.closes !== null && isClosed(p.closes, todayIso) ? `${formatPartDay(p.closes, p.closesPart ?? null)}に締め切った募集` : PAGE.current;
		case PAGE.past:
			return "過去の募集（今回の募集の条件は、まだ確認できていません）";
		case PAGE.general:
			return "特定の募集の条件ではなく、制度全体の説明に書かれている条件です";
		case PAGE.unrelated:
			return "公式ページに募集の記載がなく、どの募集の条件かは分かりません";
		case PAGE.notFetched:
			// 後から別の方法で読み、一部の条件だけを確かめた制度には、確かめたページがある
			return p.check.sources.length > 0 ? "一部の条件は、公式ページで確認できていません" : "公式ページを読み込めず、確認できていません";
		default:
			return p.check.page;
	}
}

/** 対象の分野に、制度名と概要に無い言葉が入っているか。無ければ、同じことをくり返すので画面に出さない */
export function addsScope(p: Pick<Program, "onlyFor" | "name" | "summary">): boolean {
	if (p.onlyFor === null) return false;
	const known = `${p.name} ${p.summary}`.replace(/\s/g, "");
	const words = p.onlyFor.replace(/\s/g, "").split(/[・、,，（）()/]|の|を|に|で|が|と|や|から|する|等|など/);
	return words.some((w) => w !== "" && !known.includes(w));
}

/** 確認した文書のリンクの文字 (ホスト名とパス) */
export function sourceLabel(url: string): string {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		return url;
	}
	let path = u.pathname;
	try {
		path = decodeURIComponent(path);
	} catch {
		/* 崩れた % はそのまま出す */
	}
	return (u.hostname.replace(/^www\./, "") + path).replace(/\/+$/, "");
}
