// 過去の採択先 (賞は受賞者) が載っている公式ページへのリンク。新しい年度から並べる
import { Fragment } from "preact";
import type { Program } from "../../shared/programs.ts";
import { pageText, winnersLabel } from "../../shared/resultPages.ts";

/** single: 1 つにまとまったページのときのリンクの文字 (既定は「一覧」) */
export function ResultLinks({ p, single }: { p: Program; single?: string }) {
	return (
		<>
			{p.resultPages.map((page, i) => (
				<Fragment key={page.url}>
					{i > 0 && "、"}
					<OutLink p={p} url={page.url} text={page.label === null && single !== undefined ? single : pageText(page)} />
				</Fragment>
			))}
		</>
	);
}

/** 「2026年度」「一覧」だけでは、読み上げでどの制度のリンクか分からないので、制度名と行の名前を添える */
export const OutLink = ({ p, url, text }: { p: Program; url: string; text: string }) => (
	<a href={url} target="_blank" rel="noopener noreferrer" aria-label={`${p.name} ${winnersLabel(p.kind)} ${text}`}>
		{text}
	</a>
);
