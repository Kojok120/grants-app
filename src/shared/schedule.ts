// スケジュールの画面 (/schedule) の日付の計算 (純粋関数)。
// おすすめの制度 (rank の picks) の日程 (src/data/ahead.json) を、締切の過ぎた制度を除いて日付の順に並べ、
// 注意を日程の行に付け、月の帯の位置を決める。日付は日本時間の暦の日 (YYYY-MM-DD) の文字で扱う
import type { Ahead, AheadEvent, AheadNote, Basis, EventType, TimeZoneCode } from "./ahead.ts";
import { formatPartDay, isClosed, partText } from "./catalog.ts";
import { kindsApply } from "./gate.ts";
import type { Part, Program } from "./programs.ts";
import { jstText, toJst } from "./zone.ts";

// ---------- 日付 ----------

const DAY_MS = 86_400_000;
const toTime = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const toIso = (t: number): string => new Date(t).toISOString().slice(0, 10);
const pad = (n: number): string => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number): string => `${y}-${pad(m)}-${pad(d)}`;
const yearOf = (iso: string): number => Number(iso.slice(0, 4));

export const addDays = (iso: string, n: number): string => toIso(toTime(iso) + n * DAY_MS);
export const daysBetween = (from: string, to: string): number => Math.round((toTime(to) - toTime(from)) / DAY_MS);
export const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** 年を k 年ずらす。2 月 29 日は、うるう年でなければ 28 日にする */
export function addYears(iso: string, k: number): string {
	const y = yearOf(iso) + k;
	const m = Number(iso.slice(5, 7));
	return ymd(y, m, Math.min(Number(iso.slice(8, 10)), daysInMonth(y, m)));
}

/** 日が無い日付を 1 日に決める (ahead_check.py の approx と同じ: 上旬=5・中旬=15・下旬=25・末=月末・頃や月だけ=15) */
export function dayOf(y: number, m: number, d: number | null, part: Part | null): string {
	if (d !== null) return ymd(y, m, Math.min(d, daysInMonth(y, m)));
	const PART_DAY: Record<Part, number> = { 上旬: 5, 中旬: 15, 下旬: 25, 末: daysInMonth(y, m), 頃: 15 };
	return ymd(y, m, part === null ? 15 : PART_DAY[part]);
}

/** 年が分からない日付 (月と日だけ) が、今日から先で次に来る日 */
export function nextOccurrence(m: number, d: number | null, part: Part | null, todayIso: string): string {
	const y = yearOf(todayIso);
	const here = dayOf(y, m, d, part);
	return here >= todayIso ? here : dayOf(y + 1, m, d, part);
}

/** 今日以降になるまで年をずらす数 */
function yearsUntil(iso: string, todayIso: string): number {
	let k = 0;
	while (addYears(iso, k) < todayIso) k++;
	return k;
}

/**
 * 前回の例の日程を、次に来る同じ時期に置き直す年数を、回ごとに決める。
 * 回の締切 (無ければ回のいちばん後の日程) が今日以降になるまで年をずらし、同じ回の日程は同じ年数だけずらす
 * (日程ごとにずらすと、年をまたぐ回で「締切 → 結果 → 入金」の順が崩れるため)
 */
export function roundShifts(events: readonly AheadEvent[], todayIso: string, due: DueMatch | null = null): Map<string, number> {
	const groups = new Map<string, string[]>();
	const deadlines = new Map<string, string[]>();
	for (const e of events) {
		if (e.basis !== "前回の例" || e.approx === null) continue;
		const k = e.round ?? "";
		groups.set(k, [...(groups.get(k) ?? []), e.approx]);
		if (e.type === "締切") deadlines.set(k, [...(deadlines.get(k) ?? []), e.approx]);
	}
	const out = new Map<string, number>();
	for (const [k, dates] of groups) {
		const anchor = [...(deadlines.get(k) ?? dates)].sort().at(-1);
		if (anchor !== undefined) out.set(k, yearsUntil(anchor, todayIso));
	}
	// programs.json の締切と同じ回は、その締切の年に合わせる (2 年に 1 回の制度は 2 年ずれる)
	if (due !== null && out.has(due.event.round ?? "")) out.set(due.event.round ?? "", due.years);
	return out;
}

/** 同じ回の締切とみなす、programs.json の締切との日数の差の上限 (前回の締切を、曜日をそろえて置き直すと 1〜2 日ずれる) */
const SAME_ROUND_DAYS = 7;

export interface DueMatch {
	event: AheadEvent;
	/** 日程の年から programs.json の締切の年までの差 (年の分からない日程は 0) */
	years: number;
}

/**
 * 日程の締切 (受付開始) のうち、programs.json の締切 closes (受付開始 opens) と同じ回のもの。日付が一番近いものを選び、無ければ null (二次募集など別の回の日程しか無い)。
 * 日付は programs.json を正とし、画面ごとに 1〜2 日違わないように、この日程の日付を programs.json のものに置き換える。
 * 年まで分かる確定・予定の日付は要項のとおりなので、日が同じときだけ同じ回とみなす (時間帯のある時刻は日本時間の日で比べる)
 */
function matchDay(events: readonly AheadEvent[], type: "締切" | "受付開始", iso: string | null): DueMatch | null {
	if (iso === null) return null;
	let best: (DueMatch & { gap: number }) | null = null;
	for (const e of events) {
		if (e.type !== type || e.m === null || e.end !== null) continue;
		const fixed = e.approx !== null && (e.basis === "確定" || e.basis === "予定");
		const years = e.approx === null || fixed ? 0 : yearOf(iso) - yearOf(e.approx);
		if (years < 0) continue;
		const at = e.approx === null ? dayOf(yearOf(iso), e.m, e.d, e.part) : addYears(e.approx, years);
		const day = fixed && e.time !== null && e.tz !== null ? toJst(at, e.time, e.tz).date : at;
		// 日の書かれていない日程 (3月・12月末) は、月が同じなら同じ回
		const gap = e.d === null && at.slice(0, 7) === iso.slice(0, 7) ? 0 : Math.abs(daysBetween(day, iso));
		if (gap <= (fixed ? 0 : SAME_ROUND_DAYS) && (best === null || gap < best.gap)) best = { event: e, years, gap };
	}
	return best && { event: best.event, years: best.years };
}

export const matchDue = (events: readonly AheadEvent[], closes: string | null): DueMatch | null => matchDay(events, "締切", closes);
export const matchOpen = (events: readonly AheadEvent[], opens: string | null): DueMatch | null => matchDay(events, "受付開始", opens);

// ---------- 表示の文字 ----------

/** 時間帯の名前 (時刻に添える。括弧の中に置くので括弧を含めない) */
export const TZ_LABEL: Record<TimeZoneCode, string> = {
	JST: "日本時間",
	UTC: "UTC",
	AoE: "UTC-12",
	ET: "米国東部時間",
	PT: "米国太平洋時間",
	CT: "米国中部時間",
	CET: "中央ヨーロッパ時間",
	BST: "英国夏時間",
	SGT: "シンガポール時間",
	HKT: "香港時間",
	AET: "オーストラリア東部時間",
};

/** 「1月18日」「3月下旬」「8月ごろ」「9月末」「5月」。year を渡せば頭に「2028年」を付ける (ahead_check.py の when と同じ書き方。ただし when の「頃」は「ごろ」) */
export function formatWhen(m: number, d: number | null, part: Part | null, year: number | null = null): string {
	const y = year === null ? "" : `${year}年`;
	if (d !== null) return `${y}${m}月${d}日`;
	return `${y}${m}月${part === null ? "" : partText(part)}`;
}

/**
 * 時刻の添え書き。時間帯が日本時間でなければ、日付が分かるとき (date) は日本時間を添える
 * (例 19:00（UTC。日本時間では翌日4:00）)。日付が分からなければ時間帯の名前だけ
 */
export function timeText(time: string, tz: TimeZoneCode | null, date: string | null): string {
	if (tz === null) return time;
	if (tz === "JST" || date === null) return `${time}（${TZ_LABEL[tz]}）`;
	return `${time}（${TZ_LABEL[tz]}。日本時間では${jstText(date, time, tz)}）`;
}

/** 年を書かないと取り違える日 (今日より前か、1 年以上先) だけ年を付ける */
const yearIfNeeded = (iso: string, todayIso: string): number | null => (iso < todayIso || iso >= addYears(todayIso, 1) ? yearOf(iso) : null);

/** 期間の始まりから終わりまでの年の差 (どちらかの年が分からなければ 0) */
const yearSpan = (start: number | null, end: number | null): number => (start === null || end === null ? 0 : end - start);

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;
const weekdayOf = (iso: string): string => WEEKDAYS[new Date(toTime(iso)).getUTCDay()] ?? "";

// ---------- スケジュールの行 ----------

/** .ics に書く日時 */
export interface CalTime {
	/** 日本時間の暦の日 (置き直した後) */
	date: string;
	/** 時刻 (要項の表記のまま)。無ければ終日 */
	time: string | null;
	/** 時刻の時間帯。null は日本時間 */
	tz: TimeZoneCode | null;
	/** 日が書かれていない (上旬・月だけなど)、または期間 */
	fuzzy: boolean;
}

export interface ScheduleRow {
	/** 画面の key・.ics の UID に使う (制度の id と日程の id) */
	key: string;
	programId: string;
	/** 日程の種類 (月の帯の点の形と字)。通年・未定の「応募の受付」は null */
	type: EventType | null;
	/** 内容の欄 */
	label: string;
	/** 日付の欄 (例 1月18日、3月下旬〜4月上旬、通年、入金確認後1週間以内) */
	dateText: string;
	/** 日付の欄が日付でない (相対の書き方・通年・未定)。大きな字にしない */
	plain: boolean;
	/** 曜日。前回の例・例年で年をずらした日程と、日の無い日程は null */
	weekday: string | null;
	/** 日付の下の添え書き (時刻と時間帯、予定・例年・目安) */
	subs: string[];
	basis: Basis | "見込み";
	/** 前回の例で年まで分かる日程の、前回の回の日付の書き方 (.ics の件名の「前回は…」)。それ以外は null */
	pastText: string | null;
	/** 並べ替えの日 (年が分からない日程は次に来る日)。相対の日程・通年・未定は null */
	sortDate: string | null;
	/** 月の帯に置く日 (年まで分かる日程だけ) */
	stripDate: string | null;
	/** .ics に書く日時 (年まで分かり、今日以降の日程だけ) */
	cal: CalTime | null;
	notes: AheadNote[];
}

export interface Schedule {
	/** 載せる制度 (おすすめの順。締切の過ぎた制度を除く) */
	programs: Program[];
	/** 締切の過ぎたため載せない制度の id */
	closed: string[];
	/** 日程と注意点の表の行 (日付の順) */
	rows: ScheduleRow[];
}

/**
 * programs.json と違う回 (二次募集・第2回など) の締切・受付開始の名前。回の名前が日程にあれば使い、無ければ月で言う。
 * 回の名前の年度は前回のもの (令和8年度第2回) なので外す
 */
function otherRoundLabel(e: AheadEvent, type: "締切" | "受付開始"): string {
	const round = (e.round ?? "").replace(/^(令和\d+年度|\d{4}年度)/, "").replace(/^（\d{4}年度）/, "");
	const plain = new RegExp(`^(応募|申請|公募|募集)?の?${type}$`).test(e.label);
	// 受付開始は、名前に枠や手続きが入っていれば (県への提出開始など)、そのままで見分けられる
	if (round !== "" && (type === "締切" || plain)) return `${round}の${type}`;
	if (!plain) return e.label;
	if (e.m === null) return `ほかの回の${type}`;
	return type === "締切" ? `${e.m}月に締め切る回の締切` : `ほかの回（${e.m}月）の受付開始`;
}

/** 日付の添え書き。データの値の「前回の例」「見込み」は、どちらも前回の募集の日付をもとにしたものなので、画面では「目安」と書く (説明は Schedule.tsx の凡例) */
export const BASIS_SUB: Record<ScheduleRow["basis"], string | null> = { 確定: null, 予定: "予定", 例年: "例年", 前回の例: "目安", 見込み: "目安" };

/** programs.json の締切か受付開始 */
interface ProgramDay {
	type: "締切" | "受付開始";
	iso: string;
	part: Part | null;
	basis: "確定" | "予定" | "見込み";
}

/** programs.json の日付から作る欄。日が公表されていなければ、日付の欄は時期 (1月下旬) にし、並べる位置と .ics の日はその時期の目安の日 (dayOf) にする */
function programDayFields(d: ProgramDay, basis: ScheduleRow["basis"], todayIso: string) {
	const at = d.part === null ? d.iso : dayOf(yearOf(d.iso), Number(d.iso.slice(5, 7)), null, d.part);
	return {
		type: d.type,
		dateText: formatPartDay(d.iso, d.part, yearIfNeeded(at, todayIso) === null ? d.iso : undefined),
		plain: false,
		weekday: basis === "確定" && d.part === null ? weekdayOf(d.iso) : null,
		basis,
		sortDate: at,
		stripDate: at,
	};
}

/** 締切・受付開始の行の日付を programs.json のものにする。時刻・名前・前回の回の日付は日程のものを残す */
function matchedRow(p: Program, e: AheadEvent, d: ProgramDay, todayIso: string): ScheduleRow {
	const basis = d.basis === "見込み" ? e.basis : d.basis;
	const f = programDayFields(d, basis, todayIso);
	// 今回の日付が公表されているときは、前回の回の時刻を今回のものとして出さない
	const time = e.time === null || (basis !== e.basis && e.basis === "前回の例") ? null : e.time;
	return {
		...f,
		key: `${p.id}:${e.id}`,
		programId: p.id,
		label: e.label,
		subs: [e.relative, time === null ? null : timeText(time, e.tz, d.part === null ? d.iso : null), BASIS_SUB[basis]].flatMap((s) => (s === null ? [] : [s])),
		pastText: basis === "前回の例" && e.m !== null ? formatWhen(e.m, e.d, e.part) : null,
		cal: d.part !== null && f.sortDate < todayIso ? null : { date: f.sortDate, time: d.part === null ? time : null, tz: time === null ? null : e.tz, fuzzy: d.part !== null },
		notes: [],
	};
}

/** programs.json の日付だけから作る行 (日程に同じ回の締切・受付開始が無いとき) */
function programDayRow(p: Program, d: ProgramDay, todayIso: string): ScheduleRow {
	const f = programDayFields(d, d.basis, todayIso);
	const sub = BASIS_SUB[d.basis];
	return {
		...f,
		key: `${p.id}:${d.type === "締切" ? "closes" : "opens"}`,
		programId: p.id,
		label: d.type,
		subs: sub === null ? [] : [sub],
		pastText: null,
		cal: d.part !== null && f.sortDate < todayIso ? null : { date: f.sortDate, time: null, tz: null, fuzzy: d.part !== null },
		notes: [],
	};
}

/** 1 つの日程を行にする。今日より前に終わった日程は null */
export function eventRow(p: Program, e: AheadEvent, shift: number, todayIso: string): ScheduleRow | null {
	// 日本時間に直すのは、年まで分かる 1 日の日程だけ (期間の時刻は始まりか終わりか分からない)
	const timeSub = (date: string | null): string | null => (e.time === null ? null : timeText(e.time, e.tz, e.d !== null && e.end === null ? date : null));
	const base = { key: `${p.id}:${e.id}`, programId: p.id, type: e.type, label: e.label, basis: e.basis, pastText: null, notes: [] };
	const basisSub = BASIS_SUB[e.basis];

	// 相対の日程 (例 入金確認後1週間以内): 日付が無いので帯にも .ics にも入れない
	if (e.m === null) {
		return { ...base, dateText: e.when, plain: true, weekday: null, subs: [timeSub(null), basisSub].flatMap((s) => (s === null ? [] : [s])), sortDate: null, stripDate: null, cal: null };
	}
	const end = e.end;
	// 年が分からない日程: 帯に置かず表だけに出す。並べる位置は次に来る同じ時期
	if (e.approx === null) {
		const startText = (e.until ? "〜" : "") + formatWhen(e.m, e.d, e.part);
		const endText = end === null ? "" : `〜${formatWhen(end.m, end.d, end.part)}`;
		return {
			...base,
			dateText: startText + endText,
			plain: false,
			weekday: null,
			subs: [e.relative, timeSub(null), basisSub].flatMap((s) => (s === null ? [] : [s])),
			sortDate: nextOccurrence(e.m, e.d, e.part, todayIso),
			stripDate: null,
			cal: null,
		};
	}
	// 年まで分かる日程。前回の例・例年は shift 年ずらす
	const date = addYears(e.approx, shift);
	const endDate = end !== null && end.y !== null ? addYears(dayOf(end.y, end.m, end.d, end.part), shift) : null;
	if ((endDate ?? date) < todayIso) return null;
	const moved = shift > 0 || e.basis === "前回の例";
	const span = end === null ? 0 : yearSpan(e.y, end.y);
	// 年をずらした日程は、期間の終わりが始まりの翌年か、それより先のときだけ年 (ずらした後の年) を書く。
	// - 翌年: 終わりは「翌年」。前回の例は始まりに年を付ける (いつの翌年か分かるように)。例年は毎年の時期なので付けない
	// - 2 年以上先: 終わりに年を書き、始まりも 1 年以上先なら年を書く (終わりの年から期間の長さを読み違えないため)
	const nextYear = e.basis === "前回の例" && span === 1;
	const startYear = nextYear ? yearOf(date) : moved && span < 2 ? null : yearIfNeeded(date, todayIso);
	const until = e.until ? "〜" : "";
	// 2月29日は、ずらした先がうるう年でなければ 28 日にする (addYears が直した日を使う)
	const dayAt = (d: number | null, iso: string | null): number | null => (d === null || iso === null ? d : Number(iso.slice(8, 10)));
	const startText = until + formatWhen(e.m, dayAt(e.d, date), e.part, startYear);
	const endText =
		end === null
			? ""
			: moved
				? `〜${span === 1 ? "翌年" : ""}${formatWhen(end.m, dayAt(end.d, endDate), end.part, span >= 2 && endDate !== null ? yearOf(endDate) : null)}`
				: `〜${formatWhen(end.m, end.d, end.part, endDate === null ? null : yearIfNeeded(endDate, todayIso))}`;
	// 前回の回の日付の書き方。年はずらす前の年で、終わりが翌年なら始まりに、2 年以上先なら始まりと終わりに書く
	const pastText =
		e.basis !== "前回の例"
			? null
			: until + formatWhen(e.m, e.d, e.part, span >= 1 ? e.y : null) + (end === null ? "" : `〜${span === 1 ? "翌年" : ""}${formatWhen(end.m, end.d, end.part, span >= 2 ? end.y : null)}`);
	return {
		...base,
		dateText: startText + endText,
		pastText,
		plain: false,
		weekday: moved || e.d === null || end !== null ? null : e.wd,
		subs: [e.relative, timeSub(date), basisSub].flatMap((s) => (s === null ? [] : [s])),
		sortDate: date,
		stripDate: date,
		cal: date >= todayIso ? { date, time: e.d === null ? null : e.time, tz: e.tz, fuzzy: e.d === null || end !== null } : null,
	};
}

/** 締切の日付が無い制度の「応募の受付」の行 (通年・未定) */
function applyRow(p: Program): ScheduleRow {
	return {
		key: `${p.id}:apply`,
		programId: p.id,
		type: null,
		label: "応募の受付",
		dateText: p.dateBasis === "通年" ? "通年" : "未定",
		plain: true,
		weekday: null,
		subs: [],
		basis: "確定",
		pastText: null,
		sortDate: null,
		stripDate: null,
		cal: null,
		notes: [],
	};
}

const closesDay = (p: Program): ProgramDay | null => {
	if (p.closes === null) return null;
	return { type: "締切", iso: p.closes, part: p.closesPart, basis: p.dateBasis === "見込み" || p.dateBasis === "予定" ? p.dateBasis : "確定" };
};
/** これからの受付開始 (もう始まっているものは載せない。制度の詳細と同じ) */
const opensDay = (p: Program, todayIso: string): ProgramDay | null => (p.opens === null || p.opens <= todayIso ? null : { type: "受付開始", iso: p.opens, part: p.opensPart, basis: p.opensBasis ?? "見込み" });

/** 受付中の制度 (締切が確定で、受付開始が過ぎた) */
const accepting = (p: Program, todayIso: string): boolean => p.dateBasis === "確定" && p.closes !== null && (p.opens === null || p.opens <= todayIso);

/** 回のある募集の締切だけを指す名前 (例 12月応募分の締切、第65回の締切)。通年の制度に「締切」とだけ書くと、受付が終わるように見えるため */
const roundLabel = (e: AheadEvent): string => (e.round === null ? e.label : e.label === "締切" ? `${e.round}の締切` : `${e.label}（${e.round}）`);

/** 同じ日の、同じ名前の行 (枠ごとに書かれた締切など) を 1 つにする */
function uniqueRows(rows: readonly ScheduleRow[]): ScheduleRow[] {
	const seen = new Set<string>();
	return rows.filter((r) => {
		const k = JSON.stringify([r.type, r.label, r.dateText, r.subs]);
		return !seen.has(k) && seen.add(k);
	});
}

/**
 * 1 つの制度の行 (日付の順ではない) と、注意を付けた結果。
 * legalForm は団体の種類 (ほかの種類の団体にだけ関わる注意を外す)。
 * 締切の分かる制度 (closes) には、その日付の締切の行が必ず 1 つある (おすすめ・制度を探す・詳細と同じ日付)。これからの受付開始 (opens) も同じ
 */
export function programRows(p: Program, ahead: Ahead | undefined, todayIso: string, legalForm: string | null = null): ScheduleRow[] {
	const events = ahead?.events ?? [];
	const closes = closesDay(p);
	const opens = opensDay(p, todayIso);
	const due = matchDue(events, p.closes);
	const open = matchOpen(events, opens?.iso ?? null);
	const shifts = roundShifts(events, todayIso, due);
	const always = p.closes === null && p.dateBasis === "通年";
	const all: ScheduleRow[] = [];
	for (const e of events) {
		// 受付中の制度の、年の分からない受付開始は、今の回の (過ぎた) 受付開始
		if (e.approx === null && e.m !== null && e.type === "受付開始" && (e.basis === "確定" || e.basis === "予定") && accepting(p, todayIso)) continue;
		// 通年の制度の過ぎた締切 (前のテーマの締切など) は、来年の同じ日に締切があるとは言えないので載せない
		if (always && e.type === "締切" && e.basis === "前回の例") continue;
		const day = due?.event === e ? closes : open?.event === e ? opens : null;
		// 日まで分かる確定の日程は、日付が programs.json と同じなので、要項の書き方 (その国の日付と時刻) のまま出す
		if (day !== null && (e.approx === null || e.d === null || e.basis === "前回の例" || e.basis === "例年" || e.basis !== day.basis)) {
			all.push(matchedRow(p, e, day, todayIso));
			continue;
		}
		const shift = e.approx === null ? 0 : e.basis === "前回の例" ? (shifts.get(e.round ?? "") ?? 0) : e.basis === "例年" ? yearsUntil(e.approx, todayIso) : 0;
		const r = eventRow(p, e, shift, todayIso);
		if (r === null) continue;
		if (e.type === "締切" && always) r.label = roundLabel(e);
		// programs.json と違う回 (二次募集など) の日程しか無いとき、下で足す行と見分けられるようにする
		else if (e.type === "締切" && closes !== null && due === null && e.basis === "前回の例") r.label = otherRoundLabel(e, "締切");
		else if (e.type === "受付開始" && opens !== null && open === null && e.basis === "前回の例") r.label = otherRoundLabel(e, "受付開始");
		all.push(r);
	}
	const rows = uniqueRows(all);
	if (closes !== null) {
		if (due === null) rows.push(programDayRow(p, closes, todayIso));
	} else if (always || !rows.some((r) => r.type === "締切")) rows.push(applyRow(p));
	if (opens !== null && open === null) rows.push(programDayRow(p, opens, todayIso));
	// 注意は関わる日程の行に付ける。日程が無い (または過ぎた) 注意は、最初の締切の行 (無ければ「応募の受付」の行) に付ける
	const sorted = sortRows(rows, [p.id]);
	const main = sorted.find((r) => r.type === "締切") ?? sorted.find((r) => r.type === null) ?? sorted[0];
	const byEvent = new Map(rows.map((r) => [r.key, r]));
	for (const n of ahead?.notes ?? []) {
		if (!kindsApply(n.kinds, legalForm)) continue;
		const r = (n.event === null ? undefined : byEvent.get(`${p.id}:${n.event}`)) ?? main;
		r?.notes.push(n);
	}
	return rows;
}

/** 日付の順 (同じ日は時刻のないもの・早い時刻の順、おすすめの順)。日付の無い行 (相対・通年・未定) は後ろに、おすすめの順で */
export function sortRows(rows: readonly ScheduleRow[], order: readonly string[]): ScheduleRow[] {
	const rank = new Map(order.map((id, i) => [id, i]));
	const time = (r: ScheduleRow): string => r.cal?.time ?? "";
	return rows
		.map((r, i) => ({ r, i }))
		.sort((a, b) => {
			const x = a.r;
			const y = b.r;
			if ((x.sortDate === null) !== (y.sortDate === null)) return x.sortDate === null ? 1 : -1;
			if (x.sortDate !== null && y.sortDate !== null && x.sortDate !== y.sortDate) return x.sortDate < y.sortDate ? -1 : 1;
			if (x.sortDate !== null && time(x) !== time(y)) return time(x) < time(y) ? -1 : 1;
			return (rank.get(x.programId) ?? 0) - (rank.get(y.programId) ?? 0) || a.i - b.i;
		})
		.map(({ r }) => r);
}

/**
 * スケジュールを作る。picks はおすすめの制度の id (おすすめの順)。締切が今日より前の制度は載せない。
 * programs.json に無い id は飛ばす
 */
export function buildSchedule(picks: readonly string[], findProgram: (id: string) => Program | undefined, aheadOf: (id: string) => Ahead | undefined, todayIso: string, legalForm: string | null = null): Schedule {
	const ids = [...new Set(picks)];
	const found = ids.flatMap((id) => {
		const p = findProgram(id);
		return p === undefined ? [] : [p];
	});
	const programs = found.filter((p) => !isClosed(p.closes, todayIso));
	const closed = found.filter((p) => isClosed(p.closes, todayIso)).map((p) => p.id);
	const order = programs.map((p) => p.id);
	const rows = sortRows(
		programs.flatMap((p) => programRows(p, aheadOf(p.id), todayIso, legalForm)),
		order,
	);
	return { programs, closed, rows };
}

// ---------- 月の帯 ----------

export interface StripPoint {
	key: string;
	/** 帯の左端からの位置 (0〜1) */
	x: number;
	type: EventType;
	/** 点の下の字 */
	text: string;
}

export interface StripLane {
	programId: string;
	points: StripPoint[];
	/** 最初の点から最後の点までの線 (点が 2 つ以上のとき) */
	bar: { from: number; to: number } | null;
}

export interface Strip {
	from: string;
	to: string;
	today: number;
	/** 各月の 1 日の位置と「1月」などの字 */
	months: { x: number; text: string }[];
	/** 帯に置く点のある制度だけ。最初の点の早い順 */
	lanes: StripLane[];
}

/** 点の下の字。その他は日程の名前 */
export const pointText = (r: Pick<ScheduleRow, "type" | "label">): string => (r.type === null || r.type === "その他" ? r.label : r.type);

/**
 * 月の帯の範囲と点の位置。今日の 1 週間前から、最後の点の 25 日後まで (3 か月より短くせず、1 年より長くしない)。
 * 範囲の外の日程は帯に置かない (表には出る)
 */
export function stripOf(rows: readonly ScheduleRow[], order: readonly string[], todayIso: string): Strip {
	const from = addDays(todayIso, -7);
	const limit = addDays(from, 365);
	const placed = rows.flatMap((r) => (r.stripDate !== null && r.type !== null && r.stripDate >= from && r.stripDate <= limit ? [{ r, date: r.stripDate, type: r.type }] : []));
	const last = placed.map((p) => p.date).sort().at(-1) ?? from;
	const to = [addDays(last, 25), addDays(from, 90)].sort().at(-1) ?? from;
	const span = daysBetween(from, to);
	const x = (iso: string): number => daysBetween(from, iso) / span;
	const months: { x: number; text: string }[] = [];
	for (let y = yearOf(from), m = Number(from.slice(5, 7)) + 1; ; m++) {
		if (m > 12) {
			y++;
			m = 1;
		}
		const first = ymd(y, m, 1);
		if (first > to) break;
		months.push({ x: x(first), text: `${m}月` });
	}
	const lanes: StripLane[] = [];
	for (const id of order) {
		const mine = placed.filter((p) => p.r.programId === id && p.date <= to);
		if (mine.length === 0) continue;
		const points = mine.map((p) => ({ key: p.r.key, x: x(p.date), type: p.type, text: pointText(p.r) })).sort((a, b) => a.x - b.x);
		const xs = points.map((pt) => pt.x);
		lanes.push({ programId: id, points, bar: points.length > 1 ? { from: Math.min(...xs), to: Math.max(...xs) } : null });
	}
	lanes.sort((a, b) => (a.points[0]?.x ?? 0) - (b.points[0]?.x ?? 0));
	return { from, to, today: x(todayIso), months, lanes };
}

/** 点の下の字の置き方: 点の中央 / 点から右へ / 点から左へ / 出さない (重なるため) */
export type LabelAnchor = "center" | "start" | "end" | null;

const LABEL_RANK: Partial<Record<EventType, number>> = { 締切: 0, 入金: 1, 結果: 2, 発表: 3, 最終審査: 3, 面接: 3, 表彰式: 3 };

/** 12px の字の幅の見積もり (全角 12px、半角 7px) */
export const textWidth = (s: string): number => [...s].reduce((w, c) => w + (c.charCodeAt(0) < 0x80 ? 7 : 12), 0);

/**
 * 1 つの帯の点の字を、重ならないように置く。締切・入金・結果の順に先に置き、置けない字は出さない (点は残す)。
 * width は帯の幅 (px)
 */
export function placeLabels(points: readonly Pick<StripPoint, "x" | "type" | "text">[], width: number, gap = 6): LabelAnchor[] {
	const out: LabelAnchor[] = points.map(() => null);
	const taken: [number, number][] = [];
	const order = points.map((p, i) => ({ p, i })).sort((a, b) => (LABEL_RANK[a.p.type] ?? 4) - (LABEL_RANK[b.p.type] ?? 4) || a.p.x - b.p.x);
	for (const { p, i } of order) {
		const w = textWidth(p.text);
		const at = p.x * width;
		const tries: [LabelAnchor, number][] = [
			["center", at - w / 2],
			["start", at - 6],
			["end", at - w + 6],
		];
		for (const [anchor, left] of tries) {
			const right = left + w;
			if (left < 0 || right > width) continue;
			if (taken.some(([l, r]) => left < r + gap && right > l - gap)) continue;
			taken.push([left, right]);
			out[i] = anchor;
			break;
		}
	}
	return out;
}
