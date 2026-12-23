// 制度を探す (/search)
import { useEffect, useMemo, useState } from "preact/hooks";
import { askedKeys, isBlankAnswers, summarizeAnswers } from "../../shared/answers.ts";
import { deadlineNote, deadlineView, groupByStatus, jstToday, judgeAll, matchesQuery, sortByDeadline, type Judged } from "../../shared/catalog.ts";
import { latestResult, winnersLabel } from "../../shared/resultPages.ts";
import { NeedInput } from "../components/NeedInput.tsx";
import { OutLink } from "../components/ResultLinks.tsx";
import { PROGRAMS } from "../data.ts";
import { detailHref, readSearch, searchHref, TABS, type SearchState, type Tab } from "../searchUrl.ts";
import { useProfile } from "../store.ts";
import "./Search.css";

/** 最初に出す行の数。残りは「残りの N 件を表示」で出す */
const FIRST = 12;

const TAB_LABEL: Record<Tab, string> = { match: "条件に合う", undecided: "未判定", advance: "後払い（立て替えが必要）", excluded: "対象外", all: "すべて" };
const WHY: Record<Tab, string | null> = { match: null, undecided: "未判定の理由", advance: "おすすめに入れない理由", excluded: "対象外の理由", all: "理由" };
const NONE: Record<Tab, string> = {
	match: "条件に合う制度はありません。",
	undecided: "未判定の制度はありません。",
	advance: "費用の立て替えが必要なため、おすすめから外した制度はありません。",
	excluded: "対象外の制度はありません。",
	all: "制度はありません。",
};

const isSearchPath = (): boolean => location.pathname.replace(/\/+$/, "") === "/search";

export function Search() {
	const profile = useProfile();
	const [state, setState] = useState<SearchState>(() => readSearch(location.search));
	const [showAll, setShowAll] = useState(false);
	const today = jstToday(new Date());
	const judged = useMemo(() => judgeAll(PROGRAMS, profile.answers, today), [profile.answers, today.iso]);

	// 選んだまとまりと検索語を URL に載せる (詳細から戻る・ブラウザの戻るで同じ一覧に戻すため)
	useEffect(() => {
		if (isSearchPath()) history.replaceState(history.state, "", searchHref(state));
	}, [state.tab, state.q]);
	// メニューの「制度を探す」やブラウザの戻るで URL が変わったら、それに合わせる
	useEffect(() => {
		const f = () => {
			if (!isSearchPath()) return;
			setState(readSearch(location.search));
			setShowAll(false);
		};
		addEventListener("popstate", f);
		return () => removeEventListener("popstate", f);
	}, []);

	const hit = judged.filter((j) => matchesQuery(j.program, state.q));
	const groups = groupByStatus(hit);
	const rows = state.tab === "all" ? sortByDeadline(hit) : groups[state.tab];
	const shown = showAll ? rows : rows.slice(0, FIRST);
	const count: Record<Tab, number> = { match: groups.match.length, undecided: groups.undecided.length, advance: groups.advance.length, excluded: groups.excluded.length, all: hit.length };
	const why = WHY[state.tab];
	const blank = isBlankAnswers(profile.answers);
	const summary = summarizeAnswers(profile.answers);
	const asked = askedKeys(judged.map((j) => j.verdict));
	const undecidedAll = judged.filter((j) => j.status === "undecided").length;
	const matchAll = judged.filter((j) => j.status === "match").length;

	// 「立て替えが必要」は、費用の立て替えが難しいと回答した団体にだけある
	const tabs = TABS.filter((t) => t !== "advance" || state.tab === t || judged.some((j) => j.status === t));

	const pick = (tab: Tab) => {
		setState({ ...state, tab });
		setShowAll(false);
	};

	return (
		<div class="cols">
			<main class="desk">
				<article class="paper srch">
					<h1>制度を探す</h1>
					{blank && (
						<p class="srch-lead">
							<a href="/profile">団体の情報を入力</a>すると、未判定の{undecidedAll}件も応募できるかが分かります。
						</p>
					)}
					<div class="srch-bar">
						<input
							type="search"
							class="srch-q"
							aria-label="制度名・実施団体名"
							placeholder="制度名・実施団体名で検索"
							value={state.q}
							onInput={(e) => {
								setState({ ...state, q: e.currentTarget.value });
								setShowAll(false);
							}}
						/>
						<div class="srch-tabs">
							{tabs.map((t) => (
								<button key={t} type="button" aria-pressed={state.tab === t ? "true" : "false"} onClick={() => pick(t)}>
									{TAB_LABEL[t]} {count[t]}
								</button>
							))}
						</div>
					</div>
					<table class={why ? "t srch-4" : "t"}>
						<thead>
							<tr>
								<th scope="col">制度</th>
								<th scope="col" class="srch-d">
									締切
								</th>
								<th scope="col" class="srch-w">
									過去の採択・受賞
								</th>
								{why && (
									<th scope="col" class="srch-why">
										{why}
									</th>
								)}
							</tr>
						</thead>
						<tbody>
							{shown.map((j) => (
								<Row key={j.program.id} j={j} why={why} tab={state.tab} todayIso={today.iso} href={detailHref(j.program.id, state)} />
							))}
						</tbody>
					</table>
					{rows.length === 0 && <div class="srch-empty">{state.q.trim() ? `「${state.q.trim()}」に一致する制度はありません。制度名の一部で検索してください。` : NONE[state.tab]}</div>}
					{!showAll && rows.length > FIRST && (
						<button type="button" class="btn btn2 srch-more" onClick={() => setShowAll(true)}>
							残りの{rows.length - FIRST}件を表示
						</button>
					)}
				</article>
			</main>
			<aside class="panel" aria-label="現在の条件">
				<div class="scroll">
					<h2>現在の条件</h2>
					{summary.length > 0 && <p class="srch-now">{summary.join("、")}</p>}
					{asked.length > 0 && (
						<p class="srch-now">
							<NeedInput keys={asked} />
						</p>
					)}
					<a class="srch-edit" href="/profile">
						{blank ? "条件を入力" : "条件を修正"}
					</a>
				</div>
				<div class="foot">
					<div class="srch-total">
						<span>条件に合う制度</span>
						<strong>{matchAll}件</strong>
					</div>
				</div>
			</aside>
		</div>
	);
}

function Row({ j, why, tab, todayIso, href }: { j: Judged; why: string | null; tab: Tab; todayIso: string; href: string }) {
	const d = deadlineView(j.program, todayIso, true);
	const note = deadlineNote(d, true);
	const result = latestResult(j.program);
	return (
		<tr>
			<th scope="row">
				<div class="st">
					<a class="n srch-name" href={href}>
						{j.program.name}
					</a>
					<span class="sub srch-org">
						{j.program.org}
					</span>
				</div>
			</th>
			<td data-l="締切">
				<div class="st">
					<span class={d.closed || (d.undated && d.text === "未定") ? "off" : undefined}>{d.text}</span>
					{note && <span class="sub">{note}</span>}
				</div>
			</td>
			<td data-l={result ? winnersLabel(j.program.kind) : undefined}>{result && <OutLink p={j.program} url={result.url} text={result.text} />}</td>
			{why && (
				<td data-l={why}>
					<Reasons j={j} withStatus={tab === "all"} />
				</td>
			)}
		</tr>
	);
}

/** 未判定なら決まらない条件と要入力の項目、対象外か立て替えが必要なら、その条件とこの団体の状況 */
function Reasons({ j, withStatus }: { j: Judged; withStatus: boolean }) {
	const v = j.verdict;
	const missed = j.status === "excluded" ? v.out : j.status === "advance" ? v.advance : [];
	return (
		<div class="st srch-reasons">
			{withStatus && j.status === "match" && <span class="ok">条件に合う</span>}
			{withStatus && j.status === "undecided" && <span class="b">未判定</span>}
			{withStatus && j.status === "advance" && <span class="b">立て替えが必要</span>}
			{withStatus && j.status === "excluded" && <span class="off b">対象外</span>}
			{missed.map((m) => (
				<span key={m.rule} class="st">
					<span>{m.rule}</span>
					{m.have && <span class="sub">{m.have}</span>}
				</span>
			))}
			{(j.status === "undecided" || (j.status === "advance" && v.ask.length > 0)) && (
				<>
					{v.ask.map((m) => (
						<span key={m.rule}>{m.rule}</span>
					))}
					<span>
						<NeedInput keys={[...new Set(v.ask.map((m) => m.key))]} />
					</span>
				</>
			)}
		</div>
	);
}
