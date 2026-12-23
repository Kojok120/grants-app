// ホームページの読み取り: モデルに出させる形と、その答えの照合 (純粋関数)。
// 値には根拠の文 (原文の引用) を付けさせ、引用が取ってきた本文に無い値は捨てる
import { z } from "zod";
import { ACTIVITY_STAGES, HP_FIELD_KEYS, HP_ITEM_MAX, LEGAL_FORMS, PREFECTURES, type Found, type HpFieldKey, type ReadHpFields, type ReadHpResponse, type Source } from "../../src/shared/api.ts";
import { norm } from "./text.ts";

export interface Page {
	url: string;
	title: string;
	text: string;
}

// モデルの出力の形。項目は全部必須にし、null を使わない (未記載は found=false と空文字)。各要素の最後は短い項目にする
const QuoteOut = z.object({ quote: z.string(), url: z.string() });
export const HpOutputSchema = z.object({
	fields: z.array(
		z.object({
			key: z.enum(HP_FIELD_KEYS),
			found: z.boolean(),
			value: z.string(),
			url: z.string(),
			quote: z.string(),
			note: z.string(),
			inferred: z.boolean(),
		}),
	),
	summary: z.object({ text: z.string(), quotes: z.array(QuoteOut) }),
	need: z.object({ text: z.string(), quotes: z.array(QuoteOut) }),
	activities: z.array(z.object({ name: z.string(), what: z.string(), stage: z.enum([...ACTIVITY_STAGES, ""]), url: z.string(), quote: z.string(), target: z.boolean() })),
	track: z.array(z.object({ text: z.string(), quote: z.string(), url: z.string() })),
});
export type HpOutput = z.infer<typeof HpOutputSchema>;

/** 引用として短すぎるもの (どこにでもある語) は根拠にしない */
const MIN_QUOTE = 4;

/** ページの本文をそろえたもの (途中の中身を作るたびに同じページを照合するので、ページごとに 1 回だけ作る) */
const normed = new WeakMap<Page, string>();
const normText = (p: Page): string => {
	let t = normed.get(p);
	if (t === undefined) {
		t = norm(p.text);
		normed.set(p, t);
	}
	return t;
};

/** 引用がどのページにあるか。指定の URL のページを先に見る。無ければ null */
export function locateQuote(quote: string, url: string, pages: readonly Page[]): string | null {
	const q = norm(quote);
	if (q.length < MIN_QUOTE) return null;
	const order = [...pages.filter((p) => p.url === url), ...pages.filter((p) => p.url !== url)];
	return order.find((p) => normText(p).includes(q))?.url ?? null;
}

const ERAS: [RegExp, number][] = [
	[/明治(元|\d{1,2})年/g, 1867],
	[/大正(元|\d{1,2})年/g, 1911],
	[/昭和(元|\d{1,2})年/g, 1925],
	[/平成(元|\d{1,2})年/g, 1988],
	[/令和(元|\d{1,2})年/g, 2018],
	[/(?<![A-Za-z])H(\d{1,2})[.年]/g, 1988],
	[/(?<![A-Za-z])R(\d{1,2})[.年]/g, 2018],
];

/** 文の中の西暦の年 (和暦も西暦に直す) */
export function yearsIn(s: string): number[] {
	const t = s.normalize("NFKC");
	const ys = [...t.matchAll(/(?<!\d)(1[89]\d{2}|20\d{2})(?!\d)/g)].map((m) => Number(m[1]));
	for (const [re, base] of ERAS) for (const m of t.matchAll(re)) ys.push(base + (m[1] === "元" ? 1 : Number(m[1])));
	return ys;
}

/** 文が「その年のその月」を言っているか (2015年4月・2015/04・平成27年4月 など) */
export function yearMonthIn(s: string, ym: string): boolean {
	const y = Number(ym.slice(0, 4));
	const m = Number(ym.slice(5, 7));
	if (!yearsIn(s).includes(y)) return false;
	const t = s.normalize("NFKC");
	return new RegExp(`(?<!\\d)0?${m}月|(?<!\\d)\\d{2,4}\\s*[./-]\\s*0?${m}(?!\\d)`).test(t);
}

/** 文の中の数 (全角数字・桁区切りのカンマに対応) */
export function numbersIn(s: string): number[] {
	return [...s.normalize("NFKC").replace(/(\d),(?=\d{3})/g, "$1").matchAll(/\d+/g)].map((m) => Number(m[0]));
}

const KANJI_DIGITS: Record<string, number> = { 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const KANJI_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

/** 漢数字の数 (三軒・二十四回・二〇二五年 など。万より大きい位は扱わない) */
export function kanjiNumbersIn(s: string): number[] {
	return [...s.matchAll(/[〇一二三四五六七八九十百千]+/g)].map((m) => {
		let total = 0;
		let cur = 0;
		for (const ch of m[0]) {
			const d = KANJI_DIGITS[ch];
			if (d !== undefined) cur = cur * 10 + d;
			else {
				total += (cur === 0 ? 1 : cur) * (KANJI_UNITS[ch] ?? 1);
				cur = 0;
			}
		}
		return total + cur;
	});
}

/** 実績の文の数字 (年・月・回数・人数など) がすべて引用にあるか。引用の和暦は西暦に、漢数字は数にもして比べる */
export function numbersFitQuote(text: string, quote: string): boolean {
	const have = new Set([...numbersIn(quote), ...yearsIn(quote), ...kanjiNumbersIn(quote)]);
	return numbersIn(text).every((n) => have.has(n));
}

/**
 * 雇用している人がいないと言う文 (数字の無い否定)。範囲は狭く決める:
 * - 職員・従業員・社員・スタッフ が「いません」「おりません」「いない」(過去の「いませんでした」、常勤・専従・正規だけの否定、ボランティアスタッフの否定は除く)
 * - スタッフ・職員・メンバー・運営 が全員ボランティア (理事・役員・会員だけが全員ボランティアなのは除く)
 */
const NO_EMPLOYEES: readonly RegExp[] = [
	/(?<!ボランティア|常勤の?|専従の?|正規の?|フルタイムの?)(?:職員|従業員|社員|スタッフ)(?:は|が)(?:いません|おりません|いない)(?=$|[。、.,)）」\s])/,
	/(?:スタッフ|職員|メンバー|運営)(?:は|も)?(?:全員|みな|皆)(?:が)?(?:無償の|無給の)?ボランティア(?!で(?:は|な)|じゃ)/,
];
export const saysNoEmployees = (quote: string): boolean => {
	const t = quote.normalize("NFKC");
	return NO_EMPLOYEES.some((re) => re.test(t));
};

const LEGAL_PREFIX = /(特定非営利活動法人|認定NPO法人|NPO法人|一般社団法人|公益社団法人|一般財団法人|公益財団法人|社会福祉法人|学校法人|医療法人|株式会社|合同会社|有限会社|合名会社|合資会社|\(株\)|\(同\)|\(一社\)|\(特非\))/g;

/** 団体名 (法人格を除いた部分) が引用に入っているか */
export function nameIn(quote: string, name: string): boolean {
	const core = norm(name).replace(LEGAL_PREFIX, "");
	return core.length > 0 && norm(quote).includes(core);
}

type Dropped = ReadHpResponse["dropped"][number];

/** 値の形を直す。合わなければ null */
function parseValue(key: HpFieldKey, raw: string): string | number | boolean | null {
	const v = raw.normalize("NFKC").trim();
	switch (key) {
		case "orgName":
		case "city": {
			// 表示に使うので、全角・半角は書き換えない
			const t = raw.trim();
			return t.length > 0 && t.length <= 100 ? t : null;
		}
		case "legal_form":
			return LEGAL_FORMS.find((f) => f === v) ?? (v === "NPO法人" || v === "認定NPO法人" ? "特定非営利活動法人" : null);
		case "pref":
			return PREFECTURES.find((p) => p === v) ?? null;
		case "founded":
		case "active_since":
			return /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : null;
		case "employees":
		case "members":
			return /^\d{1,6}$/.test(v) ? Number(v) : null;
		case "invested":
			return v === "yes" ? true : v === "no" ? false : null;
	}
}

/** 値が引用と食い違わないか (書いてあるとした値だけ見る。推測した値は引用の存在だけを確かめる) */
function valueFitsQuote(key: HpFieldKey, value: string | number | boolean, quote: string, inferred: boolean): boolean {
	if (inferred) return true;
	if (key === "orgName" && typeof value === "string") return nameIn(quote, value);
	if ((key === "founded" || key === "active_since") && typeof value === "string") return yearMonthIn(quote, value);
	// 従業員 0 人は「有給の職員はいません」「スタッフは全員ボランティア」のような数字の無い文からも読む
	if (key === "employees" && value === 0 && saysNoEmployees(quote)) return true;
	if ((key === "employees" || key === "members") && typeof value === "number") return numbersIn(quote).includes(value);
	if (key === "pref" && typeof value === "string") return value === "海外" || norm(quote).includes(value.replace(/[都府県]$/, ""));
	return true;
}

const EMPTY_FIELDS: ReadHpFields = { orgName: null, legal_form: null, pref: null, city: null, founded: null, active_since: null, employees: null, members: null, invested: null };

/** 「」で囲んだ語がすべて本文にある注記だけを残す (ページに無い語を引いた注記を出さない) */
function noteOk(note: string, pages: readonly Page[]): boolean {
	const all = norm(pages.map((p) => p.text).join("\n"));
	return [...note.matchAll(/「([^」]+)」/g)].every((m) => all.includes(norm(m[1] ?? "")));
}

/** 「…」を入れて n 字まで */
const cut = (s: string, n: number): string => {
	const t = s.trim();
	return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function sources(qs: readonly { quote: string; url: string }[], pages: readonly Page[]): Source[] {
	const out: Source[] = [];
	for (const q of qs) {
		const at = locateQuote(q.quote, q.url, pages);
		if (at && !out.some((o) => o.quote === q.quote)) out.push({ quote: q.quote.trim(), url: at });
	}
	return out;
}

/** モデルの答えを照合し、応答の本体にする */
export function verifyHp(out: HpOutput, pages: readonly Page[]): Omit<ReadHpResponse, "pages" | "model" | "fallback"> {
	const fields: ReadHpFields = { ...EMPTY_FIELDS };
	const dropped: Dropped[] = [];
	const notes: ReadHpResponse["notes"] = [];
	const done = new Set<HpFieldKey>();
	for (const f of out.fields) {
		if (done.has(f.key)) continue;
		const note = f.note.trim();
		if (!f.found || f.value.trim() === "") {
			if (note !== "" && noteOk(note, pages) && !notes.some((n) => n.key === f.key)) notes.push({ key: f.key, text: cut(note, 120) });
			continue;
		}
		const value = parseValue(f.key, f.value);
		if (value === null) {
			dropped.push({ key: f.key, reason: "invalid_value" });
			continue;
		}
		const url = locateQuote(f.quote, f.url, pages);
		if (url === null) {
			dropped.push({ key: f.key, reason: "quote_not_found" });
			continue;
		}
		if (!valueFitsQuote(f.key, value, f.quote, f.inferred)) {
			dropped.push({ key: f.key, reason: "value_not_in_quote" });
			continue;
		}
		done.add(f.key);
		const base = { quote: f.quote.trim(), url, inferred: f.inferred };
		const asString = (v: string | number | boolean): Found<string> | null => (typeof v === "string" ? { ...base, value: v } : null);
		switch (f.key) {
			case "employees":
			case "members":
				fields[f.key] = typeof value === "number" ? { ...base, value } : null;
				break;
			case "invested":
				fields.invested = typeof value === "boolean" ? { ...base, value } : null;
				break;
			default:
				fields[f.key] = asString(value);
		}
	}
	const summaryText = cut(out.summary.text, 400);
	const summarySources = sources(out.summary.quotes, pages);
	const needText = cut(out.need.text, 200);
	const needSources = sources(out.need.quotes, pages);
	if (summaryText !== "" && summarySources.length === 0) dropped.push({ key: "summary", reason: "quote_not_found" });
	if (needText !== "" && needSources.length === 0) dropped.push({ key: "need", reason: "quote_not_found" });

	const activities: ReadHpResponse["activities"] = [];
	for (const a of out.activities) {
		const url = locateQuote(a.quote, a.url, pages);
		if (url === null || a.name.trim() === "") {
			dropped.push({ key: "activities", reason: "quote_not_found" });
			continue;
		}
		if (activities.length < 6) activities.push({ name: cut(a.name, HP_ITEM_MAX.workName), what: cut(a.what, HP_ITEM_MAX.workWhat), stage: a.stage, target: a.target, quote: a.quote.trim(), url });
	}
	const track: ReadHpResponse["track"] = [];
	for (const t of out.track) {
		const url = locateQuote(t.quote, t.url, pages);
		if (url === null || t.text.trim() === "") {
			dropped.push({ key: "track", reason: "quote_not_found" });
			continue;
		}
		// 文に書いた数字・年月が引用に無ければ捨てる (引用の外の文から足した数字を通さない)
		if (!numbersFitQuote(t.text, t.quote)) {
			dropped.push({ key: "track", reason: "value_not_in_quote" });
			continue;
		}
		if (track.length < 6) track.push({ text: cut(t.text, HP_ITEM_MAX.track), quote: t.quote.trim(), url });
	}
	return {
		fields,
		notes,
		summary: summaryText !== "" && summarySources.length > 0 ? { text: summaryText, sources: summarySources } : null,
		need: needText !== "" && needSources.length > 0 ? { text: needText, sources: needSources } : null,
		activities,
		track,
		dropped,
	};
}
