// 配っているデータ (public/data の CSV と JSON-LD) の項目の意味。/terms の画面 (src/client/screens/Terms.tsx) に出す。
// JSON-LD の条件の項目は「/terms#項目の名前」の URL で表しているので、名前はその URL の行き先になる。
// データに項目や値を足したらここも直す (test/terms.test.ts が、ここに無い項目と値を見つけて落ちる)

/** 配っている JSON-LD で、項目の名前の前に付く URL */
export const TERMS_URL = "https://grants.kojok.dev/terms#";

/** 値の一覧。画面の文もこれから作る */
export const CAN = ["できる", "できない", "ほかの団体と組めばできる", "確認できていない"];
export const PAY = ["先に支払われる", "後払い", "後払い（申請して認められれば、一部を先に受け取れる）"];
export const CHECKED = ["公式ページで確認", "一部を公式ページで確認", "公式ページで未確認", "公式ページに条件の記載なし"];
export const PAGES = ["今回の募集", "過去の募集", "制度の説明", "募集の記載なし", "取得できず"];
/** 種類と、その補足 */
export const KINDS: Record<string, string> = { 助成金: "", 補助金: "", 賞: "", 委託: "", 伴走支援: "助言などの支援", クレジット: "サービスの利用枠", その他: "" };
/** 締切の区分と、その意味。「予定」だけは後ろに時期が付く */
export const DEADLINES: Record<string, string> = {
	確定: "公式に発表されている締切",
	予定: "公式ページに、次の回の予定として書かれている時期。時期を続けて書いています（例：予定（1月下旬））",
	目安: "前回の締切日をもとにした日付。今回の締切とは違うことがあります",
	通年: "いつでも応募できる",
	未定: "締切が分かっていない",
};

const list = (values: readonly string[]): string => `値は${values.map((v) => `「${v}」`).join("")}の${values.length}つです。`;

export interface TermRow {
	/** 項目の名前。意味が同じ項目は 1 行にまとめる */
	names: string[];
	/** 意味。1 つが 1 行 */
	meaning: string[];
}

export const TERM_GROUPS: { title: string; rows: TermRow[] }[] = [
	{
		title: "締切",
		rows: [
			{ names: ["締切"], meaning: ["応募の締切日です。日まで公表されていないときは、年と月だけを書いています（例：2027-01）。「締切の区分」が「通年」か「未定」のときは空です。"] },
			{ names: ["締切の区分"], meaning: ["締切の日付の確かさです。", ...Object.entries(DEADLINES).map(([k, v]) => `${k}：${v}`)] },
		],
	},
	{
		title: "応募できる団体",
		rows: [
			{
				names: ["会社の応募", "NPO法人の応募", "一般社団法人・一般財団法人の応募", "任意団体の応募", "個人の応募"],
				meaning: [`その種類の団体や個人が応募できるかどうかです。${list(CAN)}個人には、個人事業主を含みます。`],
			},
			{
				names: ["NPO法人に加わる条件", "一般社団法人・一般財団法人に加わる条件", "任意団体に加わる条件", "個人に加わる条件"],
				meaning: ["その種類の団体や個人が応募するときにだけ加わる条件です。"],
			},
		],
	},
	{
		title: "応募の条件",
		rows: [
			{
				names: ["対象の地域"],
				meaning: ["応募する団体の所在地か、活動する場所が限られるときの地域です。都道府県の名前か「海外」を書いています。市区町村に限られるときも、都道府県の名前で書いています。複数あるときは「・」で区切っています。"],
			},
			{ names: ["設立からの年数の上限", "設立からの年数の下限"], meaning: ["設立から何年以内か、何年以上かの条件です。単位は年です。"] },
			{ names: ["活動実績の年数の下限"], meaning: ["必要な活動の年数です。単位は年です。"] },
			{ names: ["従業員数の下限", "活動人数の下限"], meaning: ["必要な従業員の数と、活動する人の数です。単位は人です。"] },
			{ names: ["出資を受けていること"], meaning: ["「必要」なら、投資家から出資を受けていることが条件です。"] },
			{ names: ["共同応募"], meaning: ["「必要」なら、ほかの団体と組んで応募することが条件です。"] },
			{ names: ["英語"], meaning: ["「必要」なら、応募書類か発表が英語です。"] },
			{ names: ["支払い"], meaning: [`助成金などが支払われる時期です。${list(PAY)}`] },
		],
	},
	{
		title: "公式ページでの確認",
		rows: [
			{ names: ["確認の状態"], meaning: [`応募の条件を、公式サイトや募集要項の記載と照合した結果です。${list(CHECKED)}照合はAIが行い、人による確認はしていません。`] },
			{ names: ["公式ページで確認できていない条件"], meaning: ["照合で、根拠となる記載が見つからなかった条件の名前です。CSVだけにあります。"] },
			{ names: ["確認したページ"], meaning: [`照合に使ったページの種類です。${list(PAGES)}`] },
			{ names: ["確認日"], meaning: ["照合した日です。公式ページを取得できなかった制度では空です。"] },
			{ names: ["過去の採択先の公式ページ"], meaning: ["過去に採択された団体や受賞者が載っている、実施者の公式ページのURLです。"] },
		],
	},
];

/** schema.org の語彙を使っている項目と、CSV だけにある「種類」 */
export const SCHEMA_ROWS: { name: string; jsonld: string; meaning: string }[] = [
	{ name: "id", jsonld: "@id（urn:grant: のあとにid）", meaning: "制度を見分けるための文字列" },
	{ name: "制度名", jsonld: "name", meaning: "制度の名前" },
	{ name: "実施者", jsonld: "funder", meaning: "制度を実施している団体" },
	{ name: "公式ページ", jsonld: "url", meaning: "制度の公式ページ" },
	{ name: "確認した文書", jsonld: "isBasedOn", meaning: "照合に使ったページや募集要項のURL" },
	{ name: "種類", jsonld: "なし", meaning: Object.entries(KINDS).map(([k, note]) => (note ? `${k}（${note}）` : k)).join("、") },
];

/** URL の # で開ける名前の全部 */
export const TERM_NAMES: readonly string[] = [...TERM_GROUPS.flatMap((g) => g.rows.flatMap((r) => r.names)), ...SCHEMA_ROWS.map((r) => r.name)];

/** URL の # の後ろ (location.hash) が指す項目の名前。日本語のままでも %E3… の形でも読む。無い名前・壊れた % は null */
export function readTerm(hash: string): string | null {
	let name = hash.replace(/^#/, "");
	try {
		name = decodeURIComponent(name);
	} catch {
		return null;
	}
	return TERM_NAMES.includes(name) ? name : null;
}
