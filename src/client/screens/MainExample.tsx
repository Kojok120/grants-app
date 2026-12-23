import { useState } from "preact/hooks";
import { FROM_LABELS, textParts } from "../../shared/draftDoc.ts";
import { Kintaro } from "../components/Kintaro.tsx";
import { useKintaro } from "../components/useKintaro.ts";
import { EXAMPLE } from "../exampleText.ts";

/** 走ってくるのは、ページを読み込んでから初めて入口を開いたときだけ。ほかの画面から戻ったときは走らない */
let opened = false;
function takeIntro(): boolean {
	const first = !opened;
	opened = true;
	return first;
}

/** 入口の右に出す、応募書類の例。文は見本の下書きからの抜き書き (exampleText.ts) */
export function ExampleSheet() {
	const { programName, title, summary, from, section } = EXAMPLE;
	const [startsAway] = useState(takeIntro);
	const kt = useKintaro("entry", { startsAway });
	return (
		<div class="mn-side" data-kt-stage>
			<Kintaro pose="peek" class={`mn-peek${kt.moving ? " is-live" : ""}${kt.away ? " is-down" : ""}`} />
			{/* 書類より前に置いて、書類の裏を通るようにする */}
			<div class="kt-layer is-behind" ref={kt.layer} aria-hidden="true" />
			<section class="mn-sheet has-kt" aria-label="作成される応募書類の例" data-kt="sheet">
				<div class="sub">作成される応募書類の例（見本の団体は架空です）</div>
				<div class="sub">{programName}　応募書類</div>
				<div class="sub">黄色の部分は、ホームページや入力した内容に書かれていなかった項目です。ご自身で書き足してください。</div>
				<p class="mh mn-ex-title">{title}</p>
				<p class="mn-doc">
					<Text text={summary} />
				</p>
				<p class="sub mn-ex-src">出典　{from.map((x) => FROM_LABELS[x]).join("、")}</p>
				<p class="mh mn-ex-h">
					{section.no}　{section.heading}
				</p>
				{section.paragraphs.map((p, i) => (
					<p key={i} class={i === 0 ? "mn-doc" : "mn-doc mn-ex-p"}>
						<Text text={p} />
					</p>
				))}
			</section>
		</div>
	);
}

/** 【】の中は黄色の空欄で出す */
const Text = ({ text }: { text: string }) => <>{textParts(text).map((p, i) => (p.blank ? <Blank key={i} t={p.text} /> : p.text))}</>;

const Blank = ({ t }: { t: string }) => <span class="mn-blank">{t}</span>;
