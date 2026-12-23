// 制度の一覧の判定・並べ替え・まとまり分け・検索・締切の表示 (制度を探す・制度の詳細が使う純粋関数)
import { ANSWER_KEYS } from "./answers.ts";
import { conditions, gate, status, type AnswerKey, type Answers, type Status, type TermKey, type Verdict } from "./gate.ts";
import type { Part, Program } from "./programs.ts";

/** 日本時間の今日。iso は YYYY-MM-DD、date は判定 (gate) に渡すその日の UTC 0 時 */
export interface Today {
	iso: string;
	date: Date;
}

export function jstToday(now: Date): Today {
	const iso = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
	return { iso, date: new Date(`${iso}T00:00:00Z`) };
}

/** 締切が今日より前 (締切の当日はまだ受付中) */
export const isClosed = (closes: string | null, todayIso: string): boolean => closes !== null && closes < todayIso;

export interface Judged {
	program: Program;
	verdict: Verdict;
	status: Status;
	/** 今回の受付は終了 */
	closed: boolean;
}

export function judgeAll(programs: readonly Program[], a: Answers, today: Today): Judged[] {
	return programs.map((program) => {
		const verdict = gate(a, program.terms, program.closes, today.date);
		return { program, verdict, status: status(verdict), closed: isClosed(program.closes, today.iso) };
	});
}

/** 判定の結果ごとの制度の数 (受付の終わった制度も含む。「制度を探す」の件数と同じ数え方) */
export function countByStatus(js: readonly Judged[]): Record<Status, number> {
	const n: Record<Status, number> = { match: 0, undecided: 0, advance: 0, excluded: 0 };
	for (const j of js) n[j.status]++;
	return n;
}

/**
 * 項目ごとの「◯制度の判定に必要」の数: ほかの答えはそのままでその項目だけが未入力だったときに、その項目のために未判定になる制度の数。
 * 入力しても数は変わらない。ほかの答えで対象外になる制度と、費用の立て替えが難しいためおすすめの候補に入れない制度は、その項目を入力しても候補にならないので数えない
 */
export function neededCounts(programs: readonly Program[], a: Answers, today: Today): Record<AnswerKey, number> {
	const n: Record<AnswerKey, number> = { legal_form: 0, pref: 0, founded: 0, active_since: 0, members: 0, employees: 0, invested: 0, can_advance_money: 0 };
	for (const k of ANSWER_KEYS) n[k] = judgeAll(programs, { ...a, [k]: null }, today).filter((j) => j.status === "undecided" && j.verdict.ask.some((m) => m.key === k)).length;
	return n;
}

/** 対象外の理由: 合わなかった条件の種類 (gate の条件の元になった terms の項目) */
export type ExcludeReason = TermKey;

/** 理由の並び (件数が同じときの順)。gate の条件の並びと同じ */
const REASON_ORDER: readonly ExcludeReason[] = ["company", "npo", "nonprofit", "voluntary", "individual", "prefs", "max_age_years", "min_age_years", "min_track_years", "min_employees", "min_members", "needs_equity"];

/**
 * 候補の絞り込みの内訳。programs = candidates + excluded.count + advance + closed。
 * 対象外、立て替え、受付の終了の順に数える (対象外で受付も終わった制度は対象外に入れる)。
 * 対象外の理由は 1 制度を 1 つに数える: 合わない条件が複数あれば、gate の条件の並びで最初のもの。理由ごとの件数の合計は excluded.count と同じ
 */
export interface CandidateFilter {
	/** 制度の総数 */
	programs: number;
	/** 候補 (条件に合う・未判定で、受付が終わっていない) */
	candidates: number;
	/** 候補のうち未判定 (条件に合うかまだ分からない) */
	undecided: number;
	/** 対象外。reasons は件数の多い順 (同じ数なら gate の条件の並び) */
	excluded: { count: number; reasons: { key: ExcludeReason; count: number }[] };
	/** 応募はできるが、後払いで費用の立て替えが難しい */
	advance: number;
	/** 上のどちらでもないが、今回の受付が終了 */
	closed: number;
}

/** 対象外の制度の理由 (gate の条件の並びで最初に合わなかった条件の種類)。対象外でなければ null */
export function excludeReason(j: Judged, a: Answers, today: Today): ExcludeReason | null {
	if (j.status !== "excluded") return null;
	const out = conditions(a, j.program.terms, j.program.closes, today.date).find((c) => c.state === "out");
	return out?.terms[0] ?? null;
}

/** おすすめの候補 (AI に渡す制度) か: 条件に合うか未判定で、受付が終わっていない */
export const isCandidate = (j: Pick<Judged, "status" | "closed">): boolean => (j.status === "match" || j.status === "undecided") && !j.closed;

/** 判定した制度を候補と、それ以外の内訳に分ける (rank の候補と、進み具合で出す絞り込みの内訳) */
export function narrowDown(judged: readonly Judged[], a: Answers, today: Today): { candidates: Judged[]; filter: CandidateFilter } {
	const candidates: Judged[] = [];
	const reasons = new Map<ExcludeReason, number>();
	let excluded = 0;
	let advance = 0;
	let closed = 0;
	for (const j of judged) {
		if (isCandidate(j)) candidates.push(j);
		else if (j.status === "excluded") {
			excluded++;
			// gate の対象外は conditions の out から作るので、理由は必ず見つかる
			const key = excludeReason(j, a, today);
			if (key !== null) reasons.set(key, (reasons.get(key) ?? 0) + 1);
		} else if (j.status === "advance") advance++;
		else closed++;
	}
	const order = (k: ExcludeReason): number => REASON_ORDER.indexOf(k);
	return {
		candidates,
		filter: {
			programs: judged.length,
			candidates: candidates.length,
			undecided: candidates.filter((j) => j.status === "undecided").length,
			excluded: { count: excluded, reasons: [...reasons].map(([key, count]) => ({ key, count })).sort((x, y) => y.count - x.count || order(x.key) - order(y.key)) },
			advance,
			closed,
		},
	};
}

/** 受付中で締切のあるもの → 通年 → 未定 → 今回の受付が終わったもの */
function bucket(j: Judged): number {
	if (j.closed) return 3;
	if (j.program.closes !== null) return 0;
	return j.program.dateBasis === "通年" ? 1 : 2;
}

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** 締切の近い順。締切が今日より前の制度は後ろへ (その中も締切の順) */
export function sortByDeadline(js: readonly Judged[]): Judged[] {
	return [...js].sort((x, y) => bucket(x) - bucket(y) || cmp(x.program.closes ?? "", y.program.closes ?? ""));
}

/** 判定の結果ごとに分け、それぞれを締切の近い順に並べる */
export function groupByStatus(js: readonly Judged[]): Record<Status, Judged[]> {
	const sorted = sortByDeadline(js);
	return {
		match: sorted.filter((j) => j.status === "match"),
		undecided: sorted.filter((j) => j.status === "undecided"),
		advance: sorted.filter((j) => j.status === "advance"),
		excluded: sorted.filter((j) => j.status === "excluded"),
	};
}

/** 全角・半角、大文字・小文字、空白の違いを無視して比べる */
const norm = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

/** 制度名か実施者名に検索語を含む。空の検索語はすべてに一致 */
export function matchesQuery(p: Pick<Program, "name" | "org">, q: string): boolean {
	const k = norm(q);
	return k === "" || norm(p.name).includes(k) || norm(p.org).includes(k);
}

/** YYYY-MM-DD を「2027年1月18日」に。sameYearAs と同じ年なら年を省く */
export function formatDay(iso: string, sameYearAs?: string): string {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
	if (!m) return iso;
	const md = `${Number(m[2])}月${Number(m[3])}日`;
	return sameYearAs !== undefined && sameYearAs.slice(0, 4) === m[1] ? md : `${m[1]}年${md}`;
}

/** 時期の書き方。データの値の「頃」は、ほかの日付とそろえて「ごろ」と書く */
export const partText = (part: Part): string => (part === "頃" ? "ごろ" : part);

/** 日が公表されていない日付の書き方 (「2027年1月下旬」「7月ごろ」)。日があれば formatDay と同じ */
export function formatPartDay(iso: string, part: Part | null, sameYearAs?: string): string {
	return part === null ? formatDay(iso, sameYearAs) : formatDay(iso, sameYearAs).replace(/\d+日$/, partText(part));
}

export interface DeadlineView {
	/** 日付、または 通年・未定 */
	text: string;
	/** 締切の日付がない (通年・未定) */
	undated: boolean;
	/** 前回の締切日をもとにした目安の日付 (dateBasis が見込み) */
	estimated: boolean;
	/** 公式ページに次の回の予定として書かれている日付 (dateBasis が予定) */
	planned: boolean;
	/** 今回の受付は終了 */
	closed: boolean;
}

/** 目安の締切に添える文。画面に出す言葉は「目安」にそろえる (データの値の「見込み」「前回の例」は画面に出さない) */
export const ESTIMATED_NOTE = "前回の締切日をもとにした目安";
/** 次の回の予定として公式ページに書かれている締切に添える文 */
export const PLANNED_NOTE = "公式ページに予定として書かれている時期";

/** 締切に添える文 (添えることが無ければ null)。狭い列では short にする */
export function deadlineNote(d: Pick<DeadlineView, "estimated" | "planned" | "closed">, short = false): string | null {
	if (d.closed) return "今回の受付は終了";
	if (d.estimated) return short ? "目安" : ESTIMATED_NOTE;
	return d.planned ? (short ? "予定" : PLANNED_NOTE) : null;
}

/** 締切の日付の書き方。目安なら「ごろ」を付ける (受付が終わったものには付けない) */
export const aboutDay = (d: Pick<DeadlineView, "text" | "estimated" | "closed">): string => (d.estimated && !d.closed ? `${d.text}ごろ` : d.text);

/** 締切の表示。short なら今日と同じ年の年を省く (一覧の狭い列用) */
export function deadlineView(p: Pick<Program, "closes" | "dateBasis"> & Partial<Pick<Program, "closesPart">>, todayIso: string, short: boolean): DeadlineView {
	if (p.closes === null) return { text: p.dateBasis === "通年" ? "通年" : "未定", undated: true, estimated: false, planned: false, closed: false };
	return {
		text: formatPartDay(p.closes, p.closesPart ?? null, short ? todayIso : undefined),
		undated: false,
		estimated: p.dateBasis === "見込み",
		planned: p.dateBasis === "予定",
		closed: isClosed(p.closes, todayIso),
	};
}

/** これからの受付開始の表示 (例: 2027年4月1日ごろ（目安）、2027年7月ごろ（予定）)。公表されていないか、もう始まっていれば null */
export function opensText(p: Pick<Program, "opens" | "opensPart" | "opensBasis">, todayIso: string, short: boolean): string | null {
	if (p.opens === null || p.opens <= todayIso) return null;
	const text = formatPartDay(p.opens, p.opensPart, short ? todayIso : undefined);
	if (p.opensBasis === "見込み") return `${text}ごろ（目安）`;
	return p.opensBasis === "予定" ? `${text}（予定）` : text;
}
