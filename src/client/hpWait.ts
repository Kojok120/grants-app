// read-hp の進み具合と途中の中身から、待つ画面に出すものを作る純粋関数
import { yearMonth } from "../shared/answers.ts";
import type { ReadHpFields, ReadHpPreview } from "../shared/api.ts";
import type { ProgressWith } from "./api.ts";
import { waitView, type WaitStage, type WaitView } from "./wait.ts";

type HpStage = "pages" | "fields" | "verify";
/** 重みは 2026-12-22 の実測の時間の比に近い値 */
const STAGES: readonly WaitStage<HpStage>[] = [
	{ key: "pages", label: "ページを読む", weight: 25 },
	{ key: "fields", label: "団体の情報を読み取る", weight: 70 },
	{ key: "verify", label: "読み取った内容を、ホームページの記載と照らし合わせる", weight: 5 },
];

/** 値の状態。waiting=まだ届いていない / none=読み取れなかった */
export type HpRow = { label: string } & ({ status: "waiting" } | { status: "none" } | { status: "found"; text: string });

/** 団体の情報の行 (確認前)。所在地は都道府県と市区町村を 1 行にまとめる */
export function hpRows(f: Partial<ReadHpFields>): HpRow[] {
	const row = (label: string, keys: readonly (keyof ReadHpFields)[], text: () => string | null): HpRow => {
		const t = text();
		if (t) return { label, status: "found", text: t };
		return { label, status: keys.some((k) => f[k] === undefined) ? "waiting" : "none" };
	};
	const people = (v: number | undefined) => (v === undefined ? null : `${v}人`);
	return [
		row("名称", ["orgName"], () => f.orgName?.value ?? null),
		row("団体の種類", ["legal_form"], () => f.legal_form?.value ?? null),
		row("所在地", ["pref", "city"], () => `${f.pref?.value ?? ""}${f.city?.value ?? ""}`),
		row("設立年月", ["founded"], () => yearMonth(f.founded?.value ?? "")),
		row("活動を始めた時期", ["active_since"], () => yearMonth(f.active_since?.value ?? "")),
		row("活動人数", ["members"], () => people(f.members?.value)),
		row("従業員数", ["employees"], () => people(f.employees?.value)),
	];
}

export function hpWaitView(p: ProgressWith<ReadHpPreview> | null): WaitView {
	if (p === null) return waitView(STAGES, { key: "pages" });
	const pages = p.content?.pages.length ?? 0;
	const found = hpRows(p.content?.provisional.fields ?? {}).filter((r) => r.status === "found").length;
	const counts = { pages: pages > 0 ? `${pages}ページ` : "", fields: found > 0 ? `${found}項目を読み取りました` : "" };
	switch (p.stage) {
		case "writing":
			return waitView(STAGES, { key: "fields", done: p.done, total: p.total, counts });
		case "verify":
			return waitView(STAGES, { key: "verify", counts });
		case "fetch":
			// 取りに行き終えた数には読めなかったページも入るので、件数の文は全体の数と並べて出す
			return waitView(STAGES, { key: "pages", done: p.done, total: p.total, counts: { pages: p.total === null ? "" : `${p.done}/${p.total}ページ` } });
		default:
			return waitView(STAGES, { key: "fields", counts });
	}
}

/** 画面に出す URL (https:// を取り、日本語のパスは読める形にする) */
export function shortUrl(url: string): string {
	const s = url.replace(/^https?:\/\//i, "");
	try {
		return decodeURI(s);
	} catch {
		return s;
	}
}

/** 入力された URL のホスト名 (日本語のドメインは入力のまま出す) */
export const hostOf = (url: string): string => url.replace(/^https?:\/\//i, "").split(/[/?#]/)[0] ?? "";

/** 入力された URL を整える。https:// が無ければ補う。空なら null */
export function toHpUrl(input: string): string | null {
	const s = input.trim();
	if (s === "") return null;
	return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
}
