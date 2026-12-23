import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReadHpFields, ReadHpResponse } from "../src/shared/api.ts";
import { LIMITS } from "../src/shared/api.ts";
import { ACTIVITIES_INPUT_MAX, activitiesText, canRank, carryOver, EDIT_MAX, editTrack, editWork, EMPTY_PROFILE, isSameHp, isTooLong, losesEdits, orgLabel, profileFromHp, ProfileSchema, trackText, workEdits, workName, workWhat, type Profile, type Work } from "../src/shared/profile.ts";

const URL_IN = "https://yorimichi-shokudo.example/";
const at = <T,>(value: T, inferred = false) => ({ value, quote: "引用", url: URL_IN, inferred });
const NONE: ReadHpFields = { orgName: null, legal_form: null, pref: null, city: null, founded: null, active_since: null, employees: null, members: null, invested: null };
const res = (fields: Partial<ReadHpFields>, rest: Partial<Pick<ReadHpResponse, "summary" | "need" | "activities" | "track">> = {}): Pick<ReadHpResponse, "fields" | "summary" | "need" | "activities" | "track"> => ({
	fields: { ...NONE, ...fields },
	summary: null,
	need: null,
	activities: [],
	track: [],
	...rest,
});

test("HP の結果を団体の情報に: 項目は同じ名前の answers へ、要約は事業の内容、need は使いたい費用、出どころは hp", () => {
	const p = profileFromHp(
		res(
			{
				orgName: at("特定非営利活動法人よりみち食堂ネット"),
				legal_form: at("特定非営利活動法人"),
				pref: at("岡山県"),
				city: at("倉敷市"),
				founded: at("2025-04"),
				active_since: at("2023-05"),
				employees: at(0, true),
				members: at(8),
				invested: at(false),
			},
			{
				summary: { text: "こども食堂を開いている", sources: [] },
				need: { text: "冷蔵庫", sources: [] },
				activities: [{ name: "こども食堂", what: "食事を出す", stage: "実施中", target: true, quote: "引用", url: URL_IN }],
				track: [{ text: "2025年度は24回開催", quote: "引用", url: URL_IN }],
			},
		),
		` ${URL_IN} `,
	);
	assert.deepEqual(p, {
		orgName: "特定非営利活動法人よりみち食堂ネット",
		hpUrl: URL_IN,
		answers: { legal_form: "特定非営利活動法人", pref: "岡山県", founded: "2025-04", active_since: "2023-05", employees: 0, members: 8, invested: false, can_advance_money: null },
		activities: "こども食堂を開いている",
		need: "冷蔵庫",
		works: [{ name: "こども食堂", what: "食事を出す", stage: "実施中", target: true }],
		track: ["2025年度は24回開催"],
		confirmed: [],
		source: "hp",
	});
	assert.ok(ProfileSchema.safeParse(p).success);
});

test("HP の結果を団体の情報に: 読み取れなかった項目は null、要約が無ければ空。0 と false は値として残す", () => {
	const p = profileFromHp(res({ employees: at(0), invested: at(false) }), URL_IN);
	assert.equal(p.orgName, null);
	assert.equal(p.answers.employees, 0);
	assert.equal(p.answers.invested, false);
	assert.equal(p.answers.pref, null);
	assert.equal(p.answers.members, null);
	assert.equal(p.activities, "");
	assert.equal(p.need, "");
});

test("HP の結果を団体の情報に: 市区町村は判定に使わないので入れず、費用の立て替えはホームページから読まないので null", () => {
	const p = profileFromHp(res({ city: at("倉敷市") }), URL_IN);
	assert.ok(!("city" in p.answers));
	assert.equal(p.answers.can_advance_money, null);
});

test("画面に出す団体名: 見本の団体だけ「（架空）」を付け、二重には付けない", () => {
	assert.equal(orgLabel({ orgName: "NPO法人よりみち食堂ネット", source: "sample" }), "NPO法人よりみち食堂ネット（架空）");
	assert.equal(orgLabel({ orgName: "NPO法人よりみち食堂ネット（架空）", source: "sample" }), "NPO法人よりみち食堂ネット（架空）");
	assert.equal(orgLabel({ orgName: "合同会社まちかど", source: "hp" }), "合同会社まちかど");
	assert.equal(orgLabel({ orgName: "合同会社まちかど", source: "manual" }), "合同会社まちかど");
	assert.equal(orgLabel({ orgName: null, source: "sample" }), null);
	assert.equal(orgLabel({ orgName: "  ", source: "manual" }), null);
});

const work = (name: string, target = true, rest: Partial<Work> = {}): Work => ({ name, what: `${name}の説明`, stage: "実施中", target, ...rest });
const SEND: Pick<Profile, "activities" | "works" | "track"> = { activities: "食堂と送迎をしている。", works: [work("食堂"), work("教室", true, { stage: "" })], track: ["食堂を24回開催"] };

test("古い localStorage: 事業・実績・確かめた項目の無い団体の情報も読め、空として扱う", () => {
	const { works: _w, track: _t, confirmed: _c, ...old } = { ...EMPTY_PROFILE, activities: "清掃" };
	assert.deepEqual(ProfileSchema.parse(old), { ...EMPTY_PROFILE, activities: "清掃" });
});

test("AI に送る事業の内容: 入力欄の文に、対象の事業と実績を足す。事業も実績も無ければ入力欄の文だけ", () => {
	assert.equal(
		activitiesText(SEND),
		"食堂と送迎をしている。\n\n応募の対象にする事業:\n- 食堂 (実施中): 食堂の説明\n- 教室: 教室の説明\n\n団体のこれまでの実績:\n- 食堂を24回開催",
	);
	assert.equal(activitiesText({ activities: " 清掃 ", works: [], track: [] }), "清掃");
	assert.equal(activitiesText(EMPTY_PROFILE), "");
});

test("AI に送る事業の内容: チェックを外した事業は送らず、対象が一覧の事業だけであることを書く。足す文に数字を入れない", () => {
	const t = activitiesText({ ...SEND, works: [work("食堂"), work("送迎", false)] });
	assert.ok(t.includes("- 食堂 (実施中)"));
	assert.ok(!t.includes("送迎の説明"));
	assert.ok(t.includes("応募の対象は、この一覧の事業だけである。"));
	assert.ok(t.includes("応募の対象ではない事業のものを含む"));
	assert.ok(!activitiesText(SEND).includes("一覧の事業だけ"));
	assert.doesNotMatch(activitiesText({ activities: "", works: [work("食堂"), work("送迎", false)], track: ["受賞"] }), /\d/);
	// すべて外したら、対象は入力欄の文だけで決まる
	assert.equal(activitiesText({ ...SEND, works: [work("食堂", false)], track: [] }), SEND.activities);
});

test("AI に送る事業の内容: 一番長い事業と実績でも API の上限に収まり、入力欄の文も切れない。前に置いた長い文は切り、事業と実績は残す", () => {
	const long = Array.from({ length: 6 }, (_, i) => work("名".repeat(80), i > 0, { what: "説".repeat(300) }));
	const works = [...long, work("名".repeat(80), true, { what: "説".repeat(300) })];
	const track = Array.from({ length: 6 }, () => "績".repeat(200));
	const full = activitiesText({ activities: "文".repeat(ACTIVITIES_INPUT_MAX), works, track });
	assert.ok(full.length <= LIMITS.activities, `${full.length} 字`);
	assert.ok(full.startsWith("文".repeat(ACTIVITIES_INPUT_MAX)));
	const old = activitiesText({ activities: "文".repeat(LIMITS.activities), works, track });
	assert.equal(old.length, LIMITS.activities);
	assert.equal(old.slice(old.indexOf("応募の対象にする事業:")), full.slice(full.indexOf("応募の対象にする事業:")));
});

test("おすすめへ進めるか: 事業の内容と使いたい費用がどちらも空 (空白だけ) なら進めない", () => {
	assert.equal(canRank({ activities: " \n", need: "" }), false);
	assert.equal(canRank({ activities: "", need: "冷蔵庫" }), true);
	assert.equal(canRank({ activities: "食堂", need: "" }), true);
});

test("同じホームページか: http・www・末尾の / と index.html の違いは無視し、パスが違えば別", () => {
	assert.ok(isSameHp("https://www.example.org/", "http://example.org/index.html"));
	assert.ok(isSameHp("https://sites.example/view/a/", " https://sites.example/view/a "));
	assert.ok(!isSameHp("https://sites.example/view/a", "https://sites.example/view/b"));
	assert.ok(!isSameHp("https://example.org/", "https://example.com/"));
	assert.ok(!isSameHp("壊れた", "壊れた"));
});

test("読み取り直しの引き継ぎ: 手で入れた値は、新しい読み取りに値が無いときだけ残す。前のページにあった値は残さない。事業のチェックは同じ名前に残す", () => {
	const prevHp = res({ orgName: at("前の名前"), pref: at("岡山県"), members: at(8), founded: at("2025-04") });
	const prev: Profile = {
		...profileFromHp(prevHp, URL_IN),
		answers: { ...profileFromHp(prevHp, URL_IN).answers, can_advance_money: false, invested: false, employees: 0, members: 12 },
		need: "机",
		works: [work("食堂", false), work("教室")],
		confirmed: ["pref"],
	};
	const next = { ...profileFromHp(res({ employees: at(2), pref: at("広島県") }), URL_IN), works: [work("食堂"), work("教室"), work("新しい事業", false)] };
	const c = carryOver(next, prev, prevHp);
	assert.deepEqual(c.answers, { legal_form: null, pref: "広島県", founded: null, active_since: null, employees: 2, members: 12, invested: false, can_advance_money: false });
	assert.equal(c.orgName, null);
	assert.equal(c.need, "机");
	assert.deepEqual(c.works.map((w) => w.target), [false, true, false]);
	assert.deepEqual(c.confirmed, []);
});

test("読み取り直しの引き継ぎ: 前にチェックを外した実績は、同じ文なら外したまま。新しく見つかった実績は入れる", () => {
	const t = (...texts: string[]) => ({ track: texts.map((text) => ({ text, quote: "引用", url: URL_IN })) });
	const prevHp = res({}, t("24回開催", "612人が利用"));
	const prev: Profile = { ...profileFromHp(prevHp, URL_IN), track: ["24回開催"] };
	const next = profileFromHp(res({}, t("24回開催", "612人が利用", "通算80回")), URL_IN);
	assert.deepEqual(carryOver(next, prev, prevHp).track, ["24回開催", "通算80回"]);
	assert.ok(!activitiesText(prev).includes("612人"), "外した実績は AI に渡さない");
});

// ---- 読み取った内容を入れる前に聞くか (losesEdits)
const HP1 = res(
	{ orgName: at("よりみち食堂"), pref: at("岡山県"), employees: at(0, true), members: at(8) },
	{
		summary: { text: "食堂を開いている", sources: [] },
		activities: ["食堂", "送迎"].map((name) => ({ name, what: "説明", stage: "実施中" as const, target: true, quote: "引用", url: URL_IN })),
		track: ["24回開催", "612人が利用"].map((text) => ({ text, quote: "引用", url: URL_IN })),
	},
);
const PREV_HP = { url: URL_IN, readHp: HP1 };
const READ1 = profileFromHp(HP1, URL_IN);
const asks = (prev: Profile | null, next: Parameters<typeof profileFromHp>[0] = HP1, url = URL_IN) => losesEdits(profileFromHp(next, url), prev, prev?.source === "hp" ? PREV_HP : null);
const OTHER = "https://other.example/";

test("置き換える前に聞くか: 団体の情報が無い・空・読み取ったままなら聞かない (読み取りの内容や URL が変わっても)", () => {
	assert.equal(asks(null), false);
	assert.equal(asks(EMPTY_PROFILE), false);
	assert.equal(asks(READ1), false);
	assert.equal(asks(READ1, res({ pref: at("広島県") })), false);
	assert.equal(asks(READ1, res({}), OTHER), false);
});

test("置き換える前に聞くか: 引き継がれるものだけを直したなら聞かない", () => {
	const prev: Profile = {
		...READ1,
		answers: { ...READ1.answers, can_advance_money: false, invested: true },
		need: "机",
		works: READ1.works.map((w) => ({ ...w, target: w.name !== "送迎" })),
		track: ["24回開催"],
	};
	assert.equal(asks(prev), false);
	// 直した値と同じ値が読み取れたときも、失われない
	assert.equal(asks({ ...READ1, answers: { ...READ1.answers, members: 9 } }, { ...HP1, fields: { ...HP1.fields, members: at(9) } }), false);
});

test("置き換える前に聞くか: 同じ URL でも、直した値・文、消した値、確かめた値と違う値になるなら聞く", () => {
	assert.equal(asks({ ...READ1, answers: { ...READ1.answers, members: 12 } }), true);
	assert.equal(asks({ ...READ1, answers: { ...READ1.answers, members: null } }), true);
	assert.equal(asks({ ...READ1, activities: "直した文" }), true);
	assert.equal(asks({ ...READ1, activities: "" }), true);
	// 手で入れた値と違う値が、新しく読み取れた
	assert.equal(asks({ ...READ1, need: "机" }, { ...HP1, need: { text: "冷蔵庫", sources: [] } }), true);
	const confirmed: Profile = { ...READ1, confirmed: ["employees"] };
	assert.equal(asks(confirmed), false);
	assert.equal(asks(confirmed, { ...HP1, fields: { ...HP1.fields, employees: at(3) } }), true);
});

test("置き換える前に聞くか: 外したチェックは、同じ名前の事業・同じ文の実績が無くなると引き継げないので聞く", () => {
	const noRide: Profile = { ...READ1, works: READ1.works.map((w) => ({ ...w, target: w.name !== "送迎" })) };
	assert.equal(asks(noRide, { ...HP1, activities: HP1.activities.map((a) => ({ ...a, name: a.name === "送迎" ? "帰りの送迎" : a.name })) }), true);
	const noCount: Profile = { ...READ1, track: ["24回開催"] };
	assert.equal(asks(noCount, { ...HP1, track: HP1.track.map((t) => ({ ...t, text: t.text.replace("612人", "のべ612人") })) }), true);
});

test("置き換える前に聞くか: 別の URL では引き継がないので、直した所があれば聞く", () => {
	assert.equal(asks({ ...READ1, answers: { ...READ1.answers, can_advance_money: false } }, HP1, OTHER), true);
	assert.equal(asks({ ...READ1, track: ["24回開催"] }, HP1, OTHER), true);
	assert.equal(asks({ ...READ1, activities: "直した文" }, HP1, OTHER), true);
});

test("置き換える前に聞くか: 手で入力した団体の情報があれば聞く", () => {
	assert.equal(asks({ ...EMPTY_PROFILE, activities: "清掃" }), true);
	assert.equal(asks({ ...EMPTY_PROFILE, answers: { can_advance_money: false } }), true);
	// 読み取った内容と同じなら、失われるものは無い
	assert.equal(asks({ ...EMPTY_PROFILE, answers: { pref: "岡山県" } }), false);
	assert.equal(asks({ ...EMPTY_PROFILE, activities: " " }), false);
});

// ---- 読み取った事業・実績の文を直す
test("事業の文を直す: 元の文は残り、チェックは変わらない。戻すと直していない形に戻る。名前は空にできず、内容は空にできる", () => {
	const w = work("食堂", false);
	const both = editWork(editWork(w, { name: "子ども食堂" }), { what: "直した内容" });
	assert.deepEqual(both, { ...w, edited: { name: "子ども食堂", what: "直した内容" } });
	assert.deepEqual([workName(both), workWhat(both), both.target], ["子ども食堂", "直した内容", false]);
	assert.deepEqual(editWork(both, { what: w.what }), { ...w, edited: { name: "子ども食堂" } });
	assert.deepEqual(editWork(both, { name: w.name, what: w.what }), w);
	assert.deepEqual(editWork(w, { name: " \n" }), w);
	assert.equal(workWhat(editWork(w, { what: "" })), "");
	// 打っている途中の空白は残し、直したかどうかでは無視する
	assert.equal(editWork(w, { name: "食堂 " }).edited?.name, "食堂 ");
	assert.deepEqual(workEdits(editWork(w, { name: "食堂 " })), { name: false, what: false });
	assert.deepEqual(workEdits(both), { name: true, what: true });
});

test("実績の文を直す: 読み取った文を鍵にするので、直した文が別の実績と同じになっても、チェックを外した後に直しても、対応が崩れない", () => {
	let trackEdits = editTrack(undefined, "24回開催", "612人が利用");
	const p = { trackEdits, track: ["24回開催", "612人が利用"] };
	assert.equal(trackText(p, "24回開催"), "612人が利用");
	assert.equal(trackText(p, "612人が利用"), "612人が利用");
	// 同じ文になった後でも、片方だけを直せる・外せる
	trackEdits = editTrack(trackEdits, "612人が利用", "640人が利用");
	assert.equal(trackText({ trackEdits }, "24回開催"), "612人が利用");
	assert.equal(activitiesText({ activities: "", works: [], track: ["612人が利用"], trackEdits }), "団体のこれまでの実績:\n- 640人が利用");
	// 外した実績を直しても AI には渡らず、付け直すと直した文になる
	assert.equal(activitiesText({ activities: "", works: [], track: [], trackEdits }), "");
	trackEdits = editTrack(trackEdits, "24回開催", "24回開催");
	assert.deepEqual(trackEdits, [{ read: "612人が利用", text: "640人が利用" }]);
	assert.deepEqual(editTrack(trackEdits, "612人が利用", "  "), []);
});

test("AI に送る事業の内容: 直した文を送り、読み取った文は送らない。空にした所で行の形が崩れない", () => {
	const works = [editWork(work("食堂"), { name: "子ども食堂", what: "高校生まで無料" }), editWork(work("教室"), { what: " " }), editWork(work("送迎", false), { name: "外した事業" })];
	const p = { activities: "", works, track: ["24回開催", "612人が利用"], trackEdits: editTrack(undefined, "612人が利用", "のべ\n640人が利用") };
	const t = activitiesText(p);
	assert.ok(t.startsWith("応募の対象にする事業:\n- 子ども食堂 (実施中): 高校生まで無料\n- 教室 (実施中)\n応募の対象は、"), t);
	assert.ok(t.endsWith("- 24回開催\n- のべ 640人が利用"), t);
	assert.ok(!t.includes("食堂の説明") && !t.includes("612人") && !t.includes("外した事業"));
	// 保存した形が空白だけでも、空の行にしない
	assert.equal(activitiesText({ activities: "", works: [{ ...work("食堂"), edited: { name: " " } }], track: ["A"], trackEdits: [{ read: "A", text: " " }] }), "応募の対象にする事業:\n- 食堂 (実施中): 食堂の説明\n\n団体のこれまでの実績:\n- A");
});

test("直す欄の上限まで入力した文は、AI に送るときに切られない", () => {
	const name = "名".repeat(EDIT_MAX.workName);
	const what = "内".repeat(EDIT_MAX.workWhat);
	const text = "績".repeat(EDIT_MAX.track);
	const t = activitiesText({ activities: "", works: [editWork(work("食堂"), { name, what })], track: ["A"], trackEdits: editTrack(undefined, "A", text) });
	assert.ok(t.includes(`- ${name} (実施中): ${what}`) && t.includes(`- ${text}`));
	assert.equal(isTooLong(name, EDIT_MAX.workName), false);
	assert.equal(isTooLong(`${name}名`, EDIT_MAX.workName), true);
});

test("前の形の保存データ: 直した文の無い事業・実績もそのまま読め、直した文は保存して読み直しても残る", () => {
	const old = JSON.parse(JSON.stringify(READ1)) as unknown;
	assert.deepEqual(ProfileSchema.parse(old), READ1);
	const now: Profile = { ...READ1, works: READ1.works.map((w, i) => (i === 0 ? editWork(w, { name: "子ども食堂" }) : w)), trackEdits: editTrack(undefined, "24回開催", "25回開催") };
	assert.deepEqual(ProfileSchema.parse(JSON.parse(JSON.stringify(now))), now);
});

// 団体名・事業の名前と内容・実績を全部直した団体
const FIXED: Profile = {
	...READ1,
	orgName: "よりみち食堂ネット",
	works: READ1.works.map((w) => (w.name === "食堂" ? editWork({ ...w, target: false }, { name: "子ども食堂", what: "直した内容" }) : w)),
	trackEdits: editTrack(undefined, "612人が利用", "640人が利用"),
};
const reread = (next: Parameters<typeof profileFromHp>[0]) => carryOver(profileFromHp(next, URL_IN), FIXED, HP1);
const hp1With = (f: (a: ReadHpResponse["activities"][number]) => Partial<ReadHpResponse["activities"][number]>) => ({ ...HP1, activities: HP1.activities.map((a) => ({ ...a, ...f(a) })) });

test("読み取り直しの引き継ぎ: 元の文が新しい読み取りにもあれば、直した団体名・事業・実績を引き継ぎ、聞かない", () => {
	assert.deepEqual(reread(HP1), FIXED);
	assert.equal(asks(FIXED), false);
	// 並びが変わっても、同じ名前の事業に引き継ぐ
	const turned = { ...HP1, activities: [...HP1.activities].reverse(), track: [...HP1.track].reverse() };
	assert.deepEqual(reread(turned).works.map(workName), ["送迎", "子ども食堂"]);
	assert.equal(asks(FIXED, turned), false);
	// 名前が同じ事業が 2 つあっても、直した文は内容が同じほうにだけ付く
	const twin = { ...work("食堂"), what: "別の内容" };
	const two = carryOver({ ...READ1, works: [twin, ...READ1.works] }, { ...FIXED, works: [twin, ...FIXED.works] }, HP1);
	assert.deepEqual(two.works.map(workName), ["食堂", "子ども食堂", "送迎"]);
});

test("置き換える前に聞くか: 直した文の元の文が、新しい読み取りで変わっていたら聞く", () => {
	const nameOnly: Profile = { ...READ1, works: READ1.works.map((w) => editWork(w, w.name === "食堂" ? { name: "子ども食堂" } : {})) };
	const whatOnly: Profile = { ...READ1, works: READ1.works.map((w) => editWork(w, w.name === "食堂" ? { what: "直した内容" } : {})) };
	const newWhat = hp1With((a) => (a.name === "食堂" ? { what: "新しい説明" } : {}));
	const newName = hp1With((a) => (a.name === "食堂" ? { name: "地域食堂" } : {}));
	assert.equal(asks(whatOnly, newWhat), true);
	assert.equal(asks(nameOnly, newName), true);
	// 名前だけを直したなら、内容が変わっても直した名前は残るので聞かない
	assert.equal(asks(nameOnly, newWhat), false);
	assert.equal(asks({ ...READ1, orgName: "直した名前" }, { ...HP1, fields: { ...HP1.fields, orgName: at("新しい名前") } }), true);
	const track: Profile = { ...READ1, trackEdits: FIXED.trackEdits };
	assert.equal(asks(track, { ...HP1, track: HP1.track.map((t) => ({ ...t, text: t.text.replace("612人", "のべ612人") })) }), true);
	// 直した文がそのまま読み取れるようになったときは、失われない
	assert.equal(asks(nameOnly, hp1With((a) => (a.name === "食堂" ? { name: "子ども食堂" } : {}))), false);
	assert.equal(asks(track, { ...HP1, track: HP1.track.map((t) => ({ ...t, text: t.text.replace("612人", "640人") })) }), false);
	// 別のホームページには引き継がない
	for (const p of [nameOnly, whatOnly, track, { ...READ1, orgName: "直した名前" }]) assert.equal(asks(p, HP1, OTHER), true);
});
