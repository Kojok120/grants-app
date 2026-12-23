// 入口に出す応募書類の例の文。見本の下書き (src/data/sample.json の drafts) からの抜き書きで、一字も変えない。
// sample.json は大きいので入口では読まず、使う所だけをここに置く。下書きと同じであることは test/exampleText.test.ts が確かめる
import type { QUOTE_FROM, SectionKey } from "../shared/api.ts";

interface ExampleText {
	programId: string;
	/** programs.json の制度名 */
	programName: string;
	title: string;
	summary: string;
	/** summary のもとになった入力。下書きの quotes の from にあるもの */
	from: readonly (typeof QUOTE_FROM)[number][];
	/** no は下書きの画面と同じ、1 から数えた節の番号。paragraphs はその節の段落の一部 (【】は要入力) */
	section: { key: SectionKey; no: number; heading: string; paragraphs: readonly string[] };
}

export const EXAMPLE: ExampleText = {
	programId: "kagome-miraiyasai",
	programName: "2027年度 カゴメみらいやさい財団助成事業",
	title: "地元農家の野菜を生かす倉敷市のこども食堂の継続事業",
	summary:
		"倉敷市の公民館で第2・第4土曜に開いているこども食堂を、2027年度も続けるための事業です。地元の農家などから寄付された野菜を保存する業務用冷蔵庫を購入し、食事づくりに生かします。2025年度は24回開催し、のべ612人が利用しました。小中学生は無料のまま、子どもが休日に立ち寄れる場を続けます。",
	from: ["activities", "need"],
	section: {
		key: "problem",
		no: 2,
		heading: "解決したい課題",
		paragraphs: [
			"こども食堂を利用する家庭からは、【家庭の困りごと】という困りごとを聞いています。子どもが休日に一人でも立ち寄れるように、小中学生の食事は無料にしています。決まった曜日に同じ場所で開き続けることが、子どもにとっての通いやすさにつながると考えています。",
			"2026年4月からは、地元の農家3軒から季節の野菜を定期的に受け取っています。一方で、野菜の保存には、【野菜の保存で困っていること】という課題があります。こども食堂の開催は月2回のため、受け取った野菜を開催日まで良い状態で保存できる設備が必要です。",
		],
	},
};
