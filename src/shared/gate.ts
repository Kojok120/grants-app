// 応募資格の判定 (AI は使わない純粋関数)。
// 分かっていない項目は「対象外」にせず「未判定 (その項目が分かれば決まる)」に分ける。

export type Company = "yes" | "no" | "with_partner" | "unknown";
export type Pay = "prepaid" | "postpaid" | "postpaid_advance" | "unknown" | "none" | "prize";

/**
 * 助成金の支払いの時期の文。制度の詳細の画面 (下の conditions) と、AI に渡す制度の情報 (worker/lib/rank.ts・draft.ts) の両方で使う。
 * 別々に書くと、画面と AI の答えが食い違う
 */
export const PAY_TEXT: Record<Pay, string> = {
	prepaid: "助成金が先に支払われる (費用の立て替えは不要)",
	postpaid: "助成金の支払いは後払い (費用の立て替えが必要)",
	postpaid_advance: "助成金の支払いは後払い。申請して認められれば、一部を先に受け取れる",
	unknown: "支払いの時期は分からない",
	none: "お金の支給なし",
	prize: "賞金 (費用の立て替えは不要)",
};

export type ApplicantKey = "npo" | "nonprofit" | "voluntary" | "individual";

/** 制度の応募の条件 (公開データ programs.json の terms) */
export interface Terms {
	company: Company;
	/** NPO法人・一般社団法人と一般財団法人 (公益を含む)・任意団体・個人 (個人事業主を含む) が応募できるか */
	npo: Company;
	nonprofit: Company;
	voluntary: Company;
	individual: Company;
	/** その種類の団体にだけ加わる条件の文 (無い種類は項目が無い) */
	limits: Partial<Record<ApplicantKey, string>>;
	/** 応募できる団体の所在地。空なら限定なし。「海外」は海外の団体だけ */
	prefs: string[];
	/** その地域に拠点がなくても、採択後に置けばよい */
	base_ok_later: boolean;
	max_age_years: number | null;
	min_age_years: number | null;
	min_track_years: number | null;
	min_employees: number | null;
	min_members: number | null;
	needs_equity: boolean;
	needs_partner: boolean;
	english: boolean;
	pay: Pay;
}

/** 利用者の答え。null / undefined は未入力 */
export interface Answers {
	legal_form?: string | null;
	pref?: string | null;
	/** 法人の設立 (YYYY-MM) */
	founded?: string | null;
	/** 活動を始めた時期 (YYYY-MM)。法人になる前の活動を含む */
	active_since?: string | null;
	employees?: number | null;
	members?: number | null;
	invested?: boolean | null;
	can_advance_money?: boolean | null;
}

export type AnswerKey = keyof Answers;

export interface Miss {
	key: AnswerKey;
	rule: string;
	/** 利用者の答えをどう読んだか (out と advance のときだけ。団体の種類が合わないときは無いことがある) */
	have?: string;
}

export interface Verdict {
	/** 合わない条件 (1 つでもあれば対象外) */
	out: Miss[];
	/** 応募はできるが、費用の立て替えが難しいと回答しているので、おすすめの候補に入れない条件 (後払いの制度)。対象外とは書かない */
	advance: Miss[];
	/** 未入力のため決まらない条件 */
	ask: Miss[];
	/** 応募はできるが、用意や確認が要ること */
	ready: string[];
}

/**
 * match=条件に合う / undecided=未判定 / excluded=対象外 (応募できない) /
 * advance=応募はできるが、後払いで費用の立て替えが難しい (画面では「立て替えが必要」。おすすめの候補には入れない)
 */
export type Status = "match" | "undecided" | "advance" | "excluded";

/** 条件の元になる terms の項目 (base_ok_later は prefs に含める) */
export type TermKey = Exclude<keyof Terms, "base_ok_later" | "limits">;

interface ConditionBase {
	/** 元になった terms の項目。公式ページで確認できたか (programs.json の check.unchecked) の照合に使う */
	terms: TermKey[];
	/** 人が読む条件の文 */
	text: string;
}

/**
 * 制度の応募の条件 1 つと、この団体での結果。
 * ok=条件に合う / out=合わない / advance=応募はできるが費用の立て替えが難しい / ask=未入力で決まらない / ready=応募はできるが用意や確認が必要 / info=条件ではない情報 (会社も応募できる・助成金が先に支払われる)
 */
export type Condition =
	| (ConditionBase & { state: "out"; key: AnswerKey; /** 団体の種類が合わないときは、条件の文に種類の名前が入っているので無いことがある */ have?: string })
	| (ConditionBase & { state: "advance"; key: AnswerKey; have: string })
	| (ConditionBase & { state: "ask"; key: AnswerKey })
	| (ConditionBase & { state: "ok" | "ready" | "info" });

export const COMPANY_FORMS = ["株式会社", "合同会社", "合名会社", "合資会社", "有限会社"] as const;

export const isCompany = (legalForm: string): boolean => COMPANY_FORMS.some((f) => f === legalForm);

const APPLICANT_KEY: ReadonlyMap<string, ApplicantKey> = new Map([
	["特定非営利活動法人", "npo"],
	["一般社団法人", "nonprofit"],
	["一般財団法人", "nonprofit"],
	["公益社団法人", "nonprofit"],
	["公益財団法人", "nonprofit"],
	["任意団体", "voluntary"],
	["個人事業主", "individual"],
]);

/** この団体の種類の terms の項目。社会福祉法人・学校法人・医療法人・協同組合・その他はデータに無いので null */
export const applicantKey = (legalForm: string): "company" | ApplicantKey | null => (isCompany(legalForm) ? "company" : (APPLICANT_KEY.get(legalForm) ?? null));

const formName = (form: string): string => (form === "特定非営利活動法人" ? "NPO法人" : form === "その他" ? "あなたの団体" : form);

/** その種類の団体が応募できるか分かっていない (画面に「応募の条件に合います」と書かない) */
export function applicantUnsure(legalForm: string | null | undefined, t: Terms): boolean {
	const form = legalForm?.trim() ?? "";
	if (form === "") return false;
	const who = applicantKey(form);
	return who === null ? t.company !== "no" : t[who] === "unknown";
}

/**
 * 団体の種類の印 (kinds) が付いた注意を、この団体に見せるか。印が無い注意と、種類が分からない団体には見せる。
 * データに無い種類の法人 (社会福祉法人など) には、法人に関わる注意 (nonprofit を含む) だけを見せる
 */
export function kindsApply(kinds: readonly ("company" | ApplicantKey)[], legalForm: string | null | undefined): boolean {
	const form = legalForm?.trim() ?? "";
	if (kinds.length === 0 || form === "" || form === "その他") return true;
	return kinds.includes(applicantKey(form) ?? "nonprofit");
}

const PARTNER_TEXT = "ほかの団体との共同応募が必要";
const NO_COMPANY_TEXT = "非営利団体・学校・研究者などが対象 (会社は応募できない)";

/**
 * 応募できる団体の種類の条件。会社でない団体には、その種類の行だけを出す。
 * ほかの団体と組めば応募できる (with_partner) は、ここでなく conditions の「共同応募が必要」の行にする
 */
function applicantConditions(form: string, t: Terms): Condition[] {
	if (form === "") {
		const closedTo = (["company", "npo", "nonprofit", "voluntary", "individual"] as const).filter((k) => t[k] === "no");
		const cs: Condition[] = closedTo.length > 0 ? [{ state: "ask", terms: closedTo, key: "legal_form", text: "応募できる団体の種類が限られている" }] : [];
		return t.company === "yes" ? [...cs, { state: "info", terms: ["company"], text: "会社も応募できる" }] : cs;
	}
	const who = applicantKey(form);
	if (who === "company") {
		if (t.company === "no") return [{ state: "out", terms: ["company"], key: "legal_form", text: NO_COMPANY_TEXT, have: form }];
		return t.company === "yes" ? [{ state: "info", terms: ["company"], text: "会社も応募できる" }] : [];
	}
	const confirm = `${formName(form)}が応募できるかは公式ページで確認`;
	if (who === null) {
		// データに無い種類。確認の行は、会社が応募できることだけが分かっている制度に出す (全部の制度に出すと、確認が要る制度を見分けられない)
		if (t.company === "no") return [{ state: "ok", terms: ["company"], text: NO_COMPANY_TEXT }];
		return t.company === "yes" ? [{ state: "ready", terms: [], text: confirm }] : [];
	}
	const cs: Condition[] = [];
	if (t[who] === "no") return [{ state: "out", terms: [who], key: "legal_form", text: `${formName(form)}は応募できない` }];
	if (t[who] === "yes") cs.push({ state: "ok", terms: [who], text: `${formName(form)}が応募できる` });
	if (t[who] === "unknown") cs.push({ state: "ready", terms: [who], text: confirm });
	const limit = t.limits[who];
	if (limit !== undefined) cs.push({ state: "ready", terms: [who], text: limit });
	return cs;
}

/** 都道府県名の末尾 (都・府・県) を外した比べ方。北海道はそのまま */
const prefKey = (p: string): string => (p === "北海道" ? p : p.replace(/[都府県]$/, ""));

export function prefOk(pref: string, allowed: string[]): boolean {
	if (allowed.includes("全国")) return true;
	return allowed.some((x) => x !== "海外" && prefKey(x) === prefKey(pref));
}

/** YYYY-MM から基準日までの満年数 */
export function fullYears(since: string, at: Date): number {
	const m = /^(\d{4})-(\d{2})/.exec(since);
	if (!m) throw new Error(`年月の形が違う: ${since}`);
	const y = Number(m[1]);
	const mo = Number(m[2]);
	return at.getUTCFullYear() - y - (at.getUTCMonth() + 1 < mo ? 1 : 0);
}

/** 年数を数える基準日。締切が分かればその日、分からなければ今日 */
export function refDate(closes: string | null | undefined, today: Date): Date {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(closes ?? "");
	return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : today;
}

/**
 * 制度の応募の条件を、人が読む文にして 1 つずつ並べ、この団体での結果を付ける。
 * 並びは gate の out・advance・ask・ready の中の順と同じ (gate はこの一覧から作る)
 */
export function conditions(a: Answers, t: Terms, closes: string | null | undefined, today: Date): Condition[] {
	const cs: Condition[] = [];
	const need = <T,>(terms: TermKey[], key: AnswerKey, v: T | null | undefined, text: string, ok: (v: T) => boolean, have: (v: T) => string, miss: "out" | "advance" = "out") => {
		if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) cs.push({ state: "ask", terms, key, text });
		else if (!ok(v)) cs.push({ state: miss, terms, key, text, have: have(v) });
		else cs.push({ state: "ok", terms, text });
	};
	const add = (state: "ok" | "ready" | "info", terms: TermKey[], text: string) => void cs.push({ state, terms, text });

	const form = a.legal_form?.trim() ?? "";
	cs.push(...applicantConditions(form, t));
	if (t.prefs.length > 0) {
		const place = t.prefs.join("・");
		if (t.base_ok_later) {
			// 応募の時点では拠点がなくてよい (海外の制度なら、日本の団体が海外で活動する計画で応募できる)
			add(!a.pref || !prefOk(a.pref, t.prefs) ? "ready" : "ok", ["prefs"], `${place}に拠点を置くか、そこで活動する予定が必要`);
		} else if (t.prefs.length === 1 && t.prefs[0] === "海外") {
			need(["prefs"], "pref", a.pref, "海外の団体に限る", (v) => v === "海外", (v) => v);
		} else {
			need(["prefs"], "pref", a.pref, `${place}の団体に限る`, (v) => prefOk(v, t.prefs), (v) => v);
		}
	}
	const at = refDate(closes, today);
	if (t.max_age_years !== null) {
		const n = t.max_age_years;
		need(["max_age_years"], "founded", a.founded, `設立から${n}年以内`, (v) => fullYears(v, at) < n, (v) => `締切の時点で${fullYears(v, at)}年`);
	}
	if (t.min_age_years) {
		const n = t.min_age_years;
		need(["min_age_years"], "founded", a.founded, `設立から${n}年以上`, (v) => fullYears(v, at) >= n, (v) => `締切の時点で${fullYears(v, at)}年`);
	}
	if (t.min_track_years) {
		const n = t.min_track_years;
		const text = `活動実績が${n}年以上`;
		// 活動の開始が未入力でも、法人の設立から n 年たっていれば、活動実績も n 年以上ある
		if (!a.active_since && a.founded && fullYears(a.founded, at) >= n) add("ok", ["min_track_years"], text);
		else need(["min_track_years"], "active_since", a.active_since, text, (v) => fullYears(v, at) >= n, (v) => `締切の時点で${fullYears(v, at)}年`);
	}
	if (t.min_employees) {
		const n = t.min_employees;
		need(["min_employees"], "employees", a.employees, `従業員${n}人以上`, (v) => v >= n, (v) => `${v}人`);
	}
	if (t.min_members) {
		const n = t.min_members;
		need(["min_members"], "members", a.members, `${n}人以上で活動`, (v) => v >= n, (v) => `${v}人`);
	}
	if (t.needs_equity) need(["needs_equity"], "invested", a.invested, "投資家から資金調達をしていること", (v) => v, () => "出資は受けていない");
	if (t.pay === "prepaid") add("info", ["pay"], PAY_TEXT.prepaid);
	if (t.pay === "postpaid") need(["pay"], "can_advance_money", a.can_advance_money, PAY_TEXT.postpaid, (v) => v, () => "立て替えが難しいと回答", "advance");
	if (t.pay === "postpaid_advance") add("ready", ["pay"], PAY_TEXT.postpaid_advance);
	// データに無い種類と未入力では、会社の答えを目安にする
	const who = applicantKey(form) ?? "company";
	if (t[who] === "with_partner" || t.needs_partner) {
		const terms: TermKey[] = [];
		if (t[who] === "with_partner") terms.push(who);
		if (t.needs_partner) terms.push("needs_partner");
		add("ready", terms, PARTNER_TEXT);
	}
	if (t.company === "unknown" && (form === "" || isCompany(form))) add("ready", ["company"], "会社が応募できるかの記載がないため、事務局に確認が必要");
	if (t.english) add("ready", ["english"], "応募書類か発表が英語");
	return cs;
}

export function gate(a: Answers, t: Terms, closes: string | null | undefined, today: Date): Verdict {
	const cs = conditions(a, t, closes, today);
	const missed = (state: "out" | "advance"): Miss[] => cs.flatMap((c) => (c.state === state ? [{ key: c.key, rule: c.text, ...(c.have !== undefined && { have: c.have }) }] : []));
	return {
		out: missed("out"),
		advance: missed("advance"),
		ask: cs.flatMap((c) => (c.state === "ask" ? [{ key: c.key, rule: c.text }] : [])),
		ready: cs.flatMap((c) => (c.state === "ready" ? [c.text] : [])),
	};
}

export const status = (v: Verdict): Status => (v.out.length > 0 ? "excluded" : v.advance.length > 0 ? "advance" : v.ask.length > 0 ? "undecided" : "match");
