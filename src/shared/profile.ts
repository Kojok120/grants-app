// 団体の情報 (Profile) の形と、ホームページの読み取りの結果から作る純粋関数。
// 画面 (src/client/store.ts が localStorage に置く) と、見本を作るスクリプト (scripts/make-sample.ts) の両方が使う
import { z } from "zod";
import { ANSWER_KEYS } from "./answers.ts";
import { ACTIVITY_STAGES, HP_ITEM_MAX, LIMITS, type ReadHpResponse } from "./api.ts";
import type { AnswerKey } from "./gate.ts";

const WorkSchema = z.object({
	/** ホームページから読み取った名前と内容。利用者が直しても変えず、直した文は edited に置く (元に戻す・読み直しの突き合わせに使う) */
	name: z.string(),
	what: z.string(),
	/** 今の段階。分からなければ空文字 */
	stage: z.enum([...ACTIVITY_STAGES, ""]),
	/** 応募の対象にする (画面のチェック) */
	target: z.boolean(),
	/** 利用者が直した文 (直した項目だけ)。使うときは workName・workWhat で読む */
	edited: z.object({ name: z.string().optional(), what: z.string().optional() }).optional(),
});
export type Work = z.infer<typeof WorkSchema>;

const TrackEditSchema = z.object({ read: z.string(), text: z.string() });
/** 実績の直した文。read=ホームページから読み取った文 (どの実績かの鍵)、text=直した文 */
export type TrackEdit = z.infer<typeof TrackEditSchema>;

export const ProfileSchema = z.object({
	orgName: z.string().nullable(),
	hpUrl: z.string().nullable(),
	/** 判定に使う答え (src/shared/gate.ts の Answers) */
	answers: z.object({
		legal_form: z.string().nullable().optional(),
		pref: z.string().nullable().optional(),
		founded: z.string().nullable().optional(),
		active_since: z.string().nullable().optional(),
		employees: z.number().int().nonnegative().nullable().optional(),
		members: z.number().int().nonnegative().nullable().optional(),
		invested: z.boolean().nullable().optional(),
		can_advance_money: z.boolean().nullable().optional(),
	}),
	/** 事業の内容 (自由記述) */
	activities: z.string(),
	/** 何の費用に使いたいか (自由記述) */
	need: z.string(),
	// 下の 3 つは後から足した。前に置いた localStorage も読めるように既定値を付ける
	/** ホームページから読み取った事業。AI に渡すのは target のものだけ (activitiesText) */
	works: z.array(WorkSchema).default([]),
	/** 応募書類に記載できる実績のうち、画面でチェックしたもの。直した実績も、読み取った文のまま入れる。全部を AI に渡す (文は trackText) */
	track: z.array(z.string()).default([]),
	/** 直した実績だけにある。チェックを外した実績の分も残す */
	trackEdits: z.array(TrackEditSchema).optional(),
	/** ホームページの記載から推測した値のうち、利用者が確かめた項目 */
	confirmed: z.array(z.enum(ANSWER_KEYS)).default([]),
	/** manual=手で入力 / hp=ホームページから読み取り / sample=見本 */
	source: z.enum(["manual", "hp", "sample"]),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const EMPTY_PROFILE: Profile = { orgName: null, hpUrl: null, answers: {}, activities: "", need: "", works: [], track: [], confirmed: [], source: "manual" };

/**
 * read-hp の結果を団体の情報にする (docs/api.md の「団体の情報 (Profile) への入れ方」)。
 * 読み取れなかった項目は null。city は判定に使わないので入れない (画面は read-hp の結果から表示する)。
 * 費用の立て替え (can_advance_money) はホームページからは読まないので null にし、利用者に聞く
 */
export function profileFromHp(res: Pick<ReadHpResponse, "fields" | "summary" | "need" | "activities" | "track">, url: string): Profile {
	const f = res.fields;
	return {
		orgName: f.orgName?.value ?? null,
		hpUrl: url.trim(),
		answers: {
			legal_form: f.legal_form?.value ?? null,
			pref: f.pref?.value ?? null,
			founded: f.founded?.value ?? null,
			active_since: f.active_since?.value ?? null,
			employees: f.employees?.value ?? null,
			members: f.members?.value ?? null,
			invested: f.invested?.value ?? null,
			can_advance_money: null,
		},
		activities: res.summary?.text ?? "",
		need: res.need?.text ?? "",
		works: res.activities.map(({ name, what, stage, target }) => ({ name, what, stage, target })),
		track: res.track.map((t) => t.text),
		confirmed: [],
		source: "hp",
	};
}

// ---- 利用者が直した事業・実績の文

/** 事業の名前。直していればその文 (空白だけなら、読み取った名前) */
export const workName = (w: Pick<Work, "name" | "edited">): string => w.edited?.name?.trim() || w.name;
/** 事業の内容。直していればその文 (空にもできる) */
export const workWhat = (w: Pick<Work, "what" | "edited">): string => (w.edited?.what ?? w.what).trim();
/** 実績の文。read は読み取った文 (track の 1 件)。直していればその文 (空白だけなら、読み取った文) */
export const trackText = (p: Pick<Profile, "trackEdits">, read: string): string => p.trackEdits?.find((e) => e.read === read)?.text.trim() || read;

const isEdited = (now: string, read: string): boolean => now.trim() !== read.trim();
/** どの項目を直したか (前後の空白だけの違いは、直していないとみなす) */
export const workEdits = (w: Work): { name: boolean; what: boolean } => ({ name: isEdited(workName(w), w.name), what: isEdited(workWhat(w), w.what) });

/** 事業の文を直す。読み取った文に戻した項目と、空白だけの名前は、直していないことにする */
export function editWork({ edited, ...read }: Work, patch: { name?: string; what?: string }): Work {
	const { name = read.name, what = read.what } = { ...edited, ...patch };
	const next = { ...(name.trim() !== "" && name !== read.name && { name }), ...(what !== read.what && { what }) };
	return Object.keys(next).length > 0 ? { ...read, edited: next } : read;
}

/** 実績の文を直す。読み取った文に戻したときと、空白だけのときは、直していないことにする */
export function editTrack(edits: readonly TrackEdit[] | undefined, read: string, text: string): TrackEdit[] {
	const rest = (edits ?? []).filter((e) => e.read !== read);
	return text.trim() === "" || text === read ? rest : [...rest, { read, text }];
}

/** 読み直しの前と後で、同じ事業を探す。名前と内容が同じもの、名前が同じもの、直した後の名前が同じものの順 */
const sameWork = (list: readonly Work[], w: Work): Work | undefined =>
	list.find((x) => x.name === w.name && x.what === w.what) ?? list.find((x) => x.name === w.name) ?? list.find((x) => workName(x) === workName(w));

/** ホームページから読み取った、判定の項目の値。読み取れなかった項目と、ホームページからは読まない項目 (費用の立て替え) は null */
export const hpAnswer = (fields: ReadHpResponse["fields"], key: AnswerKey): ReadHpResponse["fields"][Exclude<AnswerKey, "can_advance_money">] =>
	key === "can_advance_money" ? null : fields[key];

/** ホームページの見分けに使う形。http と https、www、末尾の / と index.html の違いは無視する (同じホストに複数の団体が載るサイトがあるので、パスまで比べる)。URL として読めなければ null */
function hpKey(url: string): string | null {
	try {
		const u = new URL(url.trim());
		return u.host.replace(/^www\./, "") + u.pathname.replace(/\/index\.(?:html?|php)$/, "").replace(/\/+$/, "") + u.search;
	} catch {
		return null;
	}
}

/** 同じホームページの URL か */
export function isSameHp(a: string, b: string): boolean {
	const ka = hpKey(a);
	return ka !== null && ka === hpKey(b);
}

/** 手入力の団体の鍵 (orgKey) */
export const MANUAL_ORG = "manual";
/** どの団体かを見分ける鍵。読み取ったホームページで見分け (isSameHp と同じ見方)、手入力の団体と見本はそれぞれ 1 つ */
export function orgKey(p: Pick<Profile, "source" | "hpUrl">): string {
	if (p.source !== "hp") return p.source === "sample" ? "sample" : MANUAL_ORG;
	const url = p.hpUrl ?? "";
	return `hp ${hpKey(url) ?? url.trim()}`;
}

/**
 * 同じホームページを読み取り直したときの引き継ぎ。next は新しく読み取った団体の情報、prev と prevHp は前のもの。
 * 引き継ぐのは、新しい読み取りで値が無く、前に利用者が手で入れた (前の読み取りの値と違う) もの。費用の立て替えはいつもこれに当たる。
 * 事業のチェックは同じ名前の事業に、実績のチェックは同じ文の実績に引き継ぐ。
 * 直した団体名と、事業・実績の直した文は、元の文が新しい読み取りにもそのままあれば引き継ぐ
 */
export function carryOver(next: Profile, prev: Profile, prevHp: Pick<ReadHpResponse, "fields" | "summary" | "need" | "track">): Profile {
	const answers = { ...next.answers };
	const keep = <K extends AnswerKey>(k: K): void => {
		const mine = prev.answers[k] ?? null;
		if ((answers[k] ?? null) === null && mine !== null && mine !== hpAnswer(prevHp.fields, k)?.value) answers[k] = prev.answers[k];
	};
	for (const k of ANSWER_KEYS) keep(k);
	const text = (now: string, before: string, read: string | undefined): string => (now === "" && before !== (read ?? "") ? before : now);
	const readName = prevHp.fields.orgName?.value ?? null;
	const trackEdits = prev.trackEdits?.filter((e) => next.track.includes(e.read)) ?? [];
	return {
		...next,
		orgName: prev.orgName !== null && prev.orgName !== readName && (next.orgName ?? readName) === readName ? prev.orgName : next.orgName,
		answers,
		activities: text(next.activities, prev.activities, prevHp.summary?.text),
		need: text(next.need, prev.need, prevHp.need?.text),
		works: next.works.map((w) => {
			const mine = sameWork(prev.works, w);
			if (mine === undefined) return w;
			const { name, what } = mine.edited ?? {};
			return editWork({ ...w, target: mine.target }, { ...(mine.name === w.name && { name }), ...(mine.what === w.what && { what }) });
		}),
		track: next.track.filter((t) => prev.track.includes(t) || !prevHp.track.some((x) => x.text === t)),
		...(trackEdits.length > 0 && { trackEdits }),
	};
}

type HpRead = Pick<ReadHpResponse, "fields" | "summary" | "need" | "activities" | "track">;
/** 前に読み取ったホームページと、その結果 */
export interface PrevHp {
	url: string;
	readHp: HpRead;
}

/** 読み取った内容 (next) を入れた後の団体の情報。前と同じホームページなら引き継ぎ (carryOver)、違うホームページや手入力の団体からは引き継がない */
export function replaceWithHp(next: Profile, prev: Profile | null, prevHp: PrevHp | null): Profile {
	return prev?.source === "hp" && prevHp !== null && isSameHp(prevHp.url, next.hpUrl ?? "") ? carryOver(next, prev, prevHp.readHp) : next;
}

/**
 * 読み取った内容 (next) を入れると、手で直した所が失われるか。失われるなら、入れる前に利用者に聞く。
 * 手で直した所 = 前の読み取りの値と違う所 (消した所も含む) と、推測の値を「確認済みにする」で確かめた所。手入力の団体なら、入力した所の全部。
 * 事業と実績は、直した文も見る。入れた後も同じ値・同じ文なら、失われない。事業と実績のチェックは、同じ名前・同じ文が新しい読み取りに無ければ、引き継げないので失われるとみなす
 * (同じ事業が少し違う名前で読み取られ、外したチェックが付いて戻ることがあるため)
 */
export function losesEdits(next: Profile, prev: Profile | null, prevHp: PrevHp | null): boolean {
	if (prev === null) return false;
	const after = replaceWithHp(next, prev, prevHp);
	const read = prev.source === "hp" && prevHp !== null ? profileFromHp(prevHp.readHp, prevHp.url) : EMPTY_PROFILE;
	const plain = (v: string | number | boolean | null | undefined) => (typeof v === "string" ? v.trim() || null : (v ?? null));
	const lost = (of: (p: Profile) => string | number | boolean | null | undefined, confirmed = false): boolean => {
		const mine = plain(of(prev));
		return (confirmed || mine !== plain(of(read))) && mine !== plain(of(after));
	};
	return (
		lost((p) => p.orgName) ||
		lost((p) => p.activities) ||
		lost((p) => p.need) ||
		ANSWER_KEYS.some((k) => lost((p) => p.answers[k], prev.confirmed.includes(k))) ||
		prev.works.some((w, i) => {
			const x = sameWork(after.works, w);
			const mine = workEdits(w);
			return (
				(w.target !== (read.works[i]?.target ?? w.target) && x?.target !== w.target) ||
				(mine.name && (x === undefined || isEdited(workName(x), workName(w)))) ||
				(mine.what && (x === undefined || isEdited(workWhat(x), workWhat(w))))
			);
		}) ||
		read.track.some((t) => !prev.track.includes(t) && !(next.track.includes(t) && !after.track.includes(t))) ||
		(prev.trackEdits ?? []).some((e) => {
			const mine = trackText(prev, e.read);
			return isEdited(mine, e.read) && !next.track.some((t) => trackText(after, t) === mine);
		})
	);
}

/** 事業・実績の 1 件ごとの上限。読み取りの上限と同じにし、読み取った文が AI に渡すときに切れないようにする */
const { workName: WORK_NAME, workWhat: WORK_WHAT, track: TRACK_TEXT } = HP_ITEM_MAX;
const WORK_ITEMS = 6;
/** 事業と実績を直す入力欄の上限。AI に渡すときに切る長さと同じにし、入力した文が黙って切られないようにする */
export const EDIT_MAX = { workName: WORK_NAME, workWhat: WORK_WHAT, track: TRACK_TEXT } as const;

/**
 * 「事業の内容」の入力欄の上限。AI に送る文 (activitiesText) には事業と実績も入るので、API の上限 (LIMITS.activities) からその分を引いた数。
 * 事業と実績が一番長いときでも API の上限に収まることは test/profile.test.ts で確かめる
 */
export const ACTIVITIES_INPUT_MAX = 2000;

const flat = (s: string): string => s.replace(/\s+/g, " ").trim();
/** AI に渡すときに、途中で切られる長さか (読み取った文は、上限より長いことがある) */
export const isTooLong = (s: string, max: number): boolean => flat(s).length > max;
const oneLine = (s: string, max: number): string => {
	const t = flat(s);
	return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * AI に送る「事業の内容」(/api/rank と /api/draft の activities)。入力欄の文に、応募の対象にする事業と、これまでの実績を足す。
 * - チェックを外した事業は入れない。入力欄の文にはその事業のことが残るので、対象が一覧の事業だけであることを事実として書く (モデルは入力の中の指示には従わないので、指示の形にしない)
 * - 利用者が直した事業と実績は、直した文を入れる
 * - 件数などの数字を足さない (下書きの照合は、入力にある数字を使ってよいとみなすため)
 * - 長さが API の上限を超えるときは、入力欄の文を切る。事業と実績は落とさない
 */
export function activitiesText(p: Pick<Profile, "activities" | "works" | "track" | "trackEdits">): string {
	const works = p.works.filter((w) => w.target).slice(0, WORK_ITEMS);
	const narrowed = works.length > 0 && p.works.some((w) => !w.target);
	const blocks: string[] = [];
	if (works.length > 0) {
		const lines = works.map((w) => {
			const what = oneLine(workWhat(w), WORK_WHAT);
			return `- ${oneLine(workName(w), WORK_NAME)}${w.stage ? ` (${w.stage})` : ""}${what && `: ${what}`}`;
		});
		if (narrowed) lines.push("応募の対象は、この一覧の事業だけである。事業の内容と使いたい費用の文に一覧に無い事業のことが書いてあっても、その事業は応募の対象ではない。");
		blocks.push(["応募の対象にする事業:", ...lines].join("\n"));
	}
	if (p.track.length > 0) {
		const head = narrowed ? "団体のこれまでの実績 (応募の対象ではない事業のものを含む):" : "団体のこれまでの実績:";
		blocks.push([head, ...p.track.slice(0, WORK_ITEMS).map((t) => `- ${oneLine(trackText(p, t), TRACK_TEXT)}`)].join("\n"));
	}
	const added = blocks.join("\n\n");
	const room = LIMITS.activities - (added === "" ? 0 : added.length + 2);
	return [p.activities.trim().slice(0, room), added].filter((x) => x !== "").join("\n\n");
}

/** おすすめの制度へ進めるか。事業の内容と使いたい費用のどちらかは要る */
export const canRank = (p: Pick<Profile, "activities" | "need">): boolean => p.activities.trim() !== "" || p.need.trim() !== "";

const FICTIONAL = "（架空）";

/** 画面に出す団体名。見本の団体 (source=sample) には「（架空）」を付ける。名前が無ければ null */
export function orgLabel(p: Pick<Profile, "orgName" | "source">): string | null {
	const name = p.orgName?.trim() || null;
	if (name === null || p.source !== "sample" || name.endsWith(FICTIONAL)) return name;
	return `${name}${FICTIONAL}`;
}
