// ホームページを読んでいるあいだ、右に届いた順に出す中身。
// 読んだページは確定、団体の情報・事業と実績は確認前。届いた行の中身だけから描くので、答え直しで空に戻れば表示も戻る
import type { ReadHpPreview, ReadHpResponse } from "../../shared/api.ts";
import type { ProgressWith } from "../api.ts";
import { Kintaro } from "../components/Kintaro.tsx";
import { Check, Skeleton } from "../components/Wait.tsx";
import { hpRows, shortUrl } from "../hpWait.ts";

/** 読み取りが始まったら、団体の情報が画面に入るよう、ページの一覧はここまでにして残りをたたむ */
const PAGES_SHOWN = 4;
/** まだ届いていない行の線の幅 (%) */
const ROW_WIDTHS = [70, 45, 40, 30, 40, 25, 25];

type Page = ReadHpPreview["pages"][number];

/** 読み取りが終わり、置き換えてよいかを聞いているあいだ、右に出す中身 */
export const HpRead = ({ res: { pages, fields, activities, track } }: { res: ReadHpResponse }) => (
	<HpLive progress={{ stage: "verify", content: { pages, provisional: { fields, activities, track } } }} done />
);

/** away: 走る姿が出ているあいだ、止まった絵を隠す */
export function HpLive({ progress, done = false, away = false }: { progress: ProgressWith<ReadHpPreview> | null; done?: boolean; away?: boolean }) {
	const pages = progress?.content?.pages ?? [];
	const { fields = {}, activities = [], track = [] } = progress?.content?.provisional ?? {};
	const reading = progress === null || progress.stage === "fetch";
	const fold = Object.keys(fields).length > 0 && pages.length > PAGES_SHOWN + 1;
	const shown = fold ? pages.slice(0, PAGES_SHOWN) : pages;
	const works = activities.length + track.length;
	return (
		<div class="mn-side">
			{!done && <Kintaro pose="search" class="mn-look" away={away} />}
			<section class={done ? "mn-sheet mn-live" : "mn-sheet mn-live has-kt"} aria-label="読み取った内容" data-kt="sheet">
				<h2 class="mn-live-h">読み取った内容</h2>
				{!done && <p class="sub mn-live-sub">読み取った内容がホームページの記載と合っているかを自動で確かめてから、次の画面に表示します。</p>}
				<h3 class="mn-grp">読んだページ{pages.length > 0 && `（${pages.length}ページ）`}</h3>
				<ul class="mn-pages">
					{shown.map((p) => (
						<PageRow key={p.url} p={p} />
					))}
				</ul>
				{fold && (
					<details class="mn-more">
						<summary>ほか{pages.length - PAGES_SHOWN}ページを表示</summary>
						<ul class="mn-pages">
							{pages.slice(PAGES_SHOWN).map((p) => (
								<PageRow key={p.url} p={p} />
							))}
						</ul>
					</details>
				)}
				{reading && <Skeleton widths={[55]} />}
				<h3 class="mn-grp">読み取った団体の情報{!done && "（確認前）"}</h3>
				<dl class="mn-kv">
					{hpRows(fields).map((r, i) => (
						<div key={r.label} data-kt="row" data-kt-state={r.status === "waiting" ? "waiting" : "done"}>
							<dt>{r.label}</dt>
							{r.status === "waiting" ? (
								<dd key="waiting">
									<Skeleton widths={[ROW_WIDTHS[i] ?? 40]} />
								</dd>
							) : (
								<dd key="arrived" class={r.status === "none" ? "wait-new is-none" : "wait-new"}>
									{r.status === "none" ? "読み取れませんでした" : r.text}
								</dd>
							)}
						</div>
					))}
				</dl>
				<h3 class="mn-grp">事業と実績</h3>
				<ul class="mn-works">
					{activities.map((a, i) => (
						<li key={`a${i}`} class="wait-new">
							<span class="b">{a.name}</span>
							<br />
							{a.what}
						</li>
					))}
					{track.map((t, i) => (
						<li key={`t${i}`} class="wait-new">
							{t.text}
						</li>
					))}
				</ul>
				{progress?.stage !== "verify" && <Skeleton widths={works === 0 ? [70, 55, 62] : [60]} />}
				{progress?.stage === "verify" && works === 0 && <p class="sub mn-live-sub">事業と実績は読み取れませんでした。</p>}
			</section>
		</div>
	);
}

const PageRow = ({ p }: { p: Page }) => (
	<li class="wait-new">
		<span class="mn-ck">
			<Check />
		</span>
		<span>{p.title || shortUrl(p.url)}</span>
		<span class="mn-page-url">{shortUrl(p.url)}</span>
	</li>
);
