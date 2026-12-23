// 制度の詳細 (/programs/:id)
import { Fragment, type ComponentChildren } from "preact";
import { addsScope, checkLabel, checkOf, roundText, sourceLabel } from "../../shared/check.ts";
import { aboutDay, deadlineNote, deadlineView, formatDay, jstToday, opensText } from "../../shared/catalog.ts";
import { advanceText, draftOffer, excludedText } from "../../shared/fit.ts";
import { applicantUnsure, conditions, gate, status, type Condition } from "../../shared/gate.ts";
import type { Program } from "../../shared/programs.ts";
import { winnersLabel, winnersNote } from "../../shared/resultPages.ts";
import { NeedInput } from "../components/NeedInput.tsx";
import { ResultLinks } from "../components/ResultLinks.tsx";
import { findProgram } from "../data.ts";
import { requestDraft } from "../draftRequest.ts";
import { useHasDraft } from "../drafts.ts";
import { useRank } from "../results.ts";
import { href, isPlainClick } from "../router.ts";
import { backTo } from "../searchUrl.ts";
import { useProfile } from "../store.ts";
import "./Detail.css";

/** 類似の採択事例 (おすすめの制度の結果 (rank) の cases)。要項や採択一覧の転載はせず、自分たちの言葉で書いたものだけ */
export interface SimilarCase {
	org: string;
	year: number;
	/** 採択 / 受賞 / 最終候補 など */
	result: string;
	/** その団体の事業 */
	what: string;
	/** この団体との類似点 */
	similarity: string;
	/** 結果を確かめられる公式ページ */
	url?: string | null;
}

/** 先に知っておくこと (要項の引用は受け取らない) */
export interface AheadItem {
	title: string;
	note: string;
	/** 関わる日付 (例: 2027年3月18日(木)) */
	date?: string | null;
}

export function Detail({ id, ahead }: { id: string; ahead?: readonly AheadItem[] }) {
	const profile = useProfile();
	const rank = useRank(profile);
	const hasDraft = useHasDraft(profile)(id);
	const p = findProgram(id);
	if (!p) return <NotFound />;
	const today = jstToday(new Date());
	const cs = conditions(profile.answers, p.terms, p.closes, today.date);
	const v = gate(profile.answers, p.terms, p.closes, today.date);
	const st = status(v);
	const back = backTo(location.search);
	const d = deadlineView(p, today.iso, false);
	const note = deadlineNote(d);
	const opens = opensText(p, today.iso, false);
	const offer = draftOffer(v, d.closed, hasDraft);
	// おすすめの制度に入っていれば、その類似の採択事例
	const pick = rank.status === "ready" ? rank.rank.picks.find((x) => x.id === id) : undefined;
	const cases = pick?.cases ?? [];
	const advance = advanceText(pick !== undefined);
	return (
		<div class="cols">
			<main class="desk">
				<article class="paper">
					<section>
						<a class="dtl-back" href={back.href}>
							<svg aria-hidden="true" width="7" height="12" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="1.8">
								<path d="M7 1 1.5 6.5 7 12" />
							</svg>
							{back.label}
						</a>
						<h1>{p.name}</h1>
						<table class="t dtl-kv">
							<colgroup>
								<col style={{ width: "26%" }} />
								<col />
							</colgroup>
							<tbody>
								<Kv label="締切">
									<span class={`b dtl-big${d.closed ? " off" : ""}`}>{aboutDay(d)}</span>
									{note !== null && <div class="sub">{note}</div>}
									{opens !== null && <div class="sub">受付開始 {opens}</div>}
								</Kv>
								<Kv label={p.kind === "賞" ? "賞金" : "金額"}>{p.amount}</Kv>
								<Kv label="概要">{p.summary}</Kv>
								{addsScope(p) && <Kv label="対象">{p.onlyFor}</Kv>}
								<Kv label="種類">{p.kind}</Kv>
								<Kv label="実施者">{p.org}</Kv>
								{p.resultPages.length > 0 && (
									<Kv label={winnersLabel(p.kind)}>
										<ResultLinks p={p} single={p.kind === "賞" ? "受賞者の一覧" : "採択先の一覧"} />
										<div class="sub">{winnersNote(p.kind)}</div>
									</Kv>
								)}
							</tbody>
						</table>
					</section>
					<section>
						<h2 class="dtl-h2">応募の条件</h2>
						<p class="dtl-verdict">
							{st === "match" && (applicantUnsure(profile.answers.legal_form, p.terms) ? "あなたの団体が応募できるかは、公式ページで確認が必要です。" : "あなたの団体は、下の条件に合います。ほかの条件は公式ページで確認してください。")}
							{st === "excluded" && excludedText(v)}
							{st === "advance" && advance.what + advance.next}
							{(st === "undecided" || (st === "advance" && v.ask.length > 0)) && (
								<>
									団体の情報に未入力の項目があるため、応募できるかまだ分かりません。入力すると分かります。<a href="/profile">団体の情報を入力</a>
								</>
							)}
						</p>
						{cs.length > 0 && (
							<table class="t dtl-cond">
								<colgroup>
									<col style={{ width: "50%" }} />
									<col style={{ width: "25%" }} />
									<col style={{ width: "25%" }} />
								</colgroup>
								<thead>
									<tr>
										<th scope="col">条件</th>
										<th scope="col">あなたの団体</th>
										<th scope="col">公式ページの記載</th>
									</tr>
								</thead>
								<tbody>
									{cs.map((c) => (
										<tr key={c.text}>
											<th scope="row">{c.text}</th>
											{c.state === "info" ? <td /> : <td data-l="あなたの団体"><Judge c={c} /></td>}
											<td data-l="公式ページの記載">{checkLabel(checkOf(c, p.terms, p.check), p.check.page)}</td>
										</tr>
									))}
								</tbody>
							</table>
						)}
						<CheckNote check={p.check} round={roundText(p, today.iso)} />
					</section>
					{ahead && ahead.length > 0 && <KnowBefore items={ahead} />}
					{cases.length > 0 && <SimilarCases kind={p.kind} cases={cases} stale={rank.status === "ready" && rank.stale} />}
				</article>
			</main>
			<aside class="panel dtl-panel" aria-label="応募書類の下書きと公式サイト">
				{(offer.note !== null || v.ready.length > 0) && (
					<div class="scroll">
						{offer.note !== null && (
							<section>
								<h2 class="dtl-panel-h">応募書類の下書き</h2>
								<p class="line dtl-item">{offer.note}</p>
							</section>
						)}
						{v.ready.length > 0 && (
							<section>
								<h2 class="dtl-panel-h">提出前の確認事項</h2>
								{v.ready.map((r) => (
									<div key={r} class="line dtl-item">
										<span class="mark">{r}</span>
									</div>
								))}
							</section>
						)}
					</div>
				)}
				<div class="foot dtl-foot">
					{offer.label !== null && (
						<a class="btn" href={href({ name: "draft", id: p.id })} onClick={(e) => !hasDraft && isPlainClick(e) && requestDraft(p.id)}>
							{offer.label}
						</a>
					)}
					{!offer.create && (
						<a class={offer.label === null ? "btn" : "btn btn2"} href="/profile">
							団体の情報を修正
						</a>
					)}
					<a class="btn btn2" href={p.url} target="_blank" rel="noopener noreferrer">
						公式サイトを開く
					</a>
				</div>
			</aside>
		</div>
	);
}

function Kv({ label, children }: { label: string; children: ComponentChildren }) {
	return (
		<tr>
			<th scope="row">{label}</th>
			<td>{children}</td>
		</tr>
	);
}

/** この団体で合うか・対象外か・立て替えが難しいか・要入力か */
function Judge({ c }: { c: Condition }) {
	switch (c.state) {
		case "ok":
			return <span class="ok">条件に合う</span>;
		case "out":
			return (
				<span class="st">
					<span class="off">対象外</span>
					{c.have !== undefined && <span class="sub">{c.have}</span>}
				</span>
			);
		case "advance":
			return <>{c.have}</>;
		case "ask":
			return <NeedInput keys={[c.key]} />;
		case "ready":
			return <span class="mark">提出前の確認事項</span>;
		case "info":
			return null;
	}
}

/** 条件をいつ、どのページで確かめたか */
function CheckNote({ check, round }: { check: Program["check"]; round: string }) {
	return (
		<dl class="dtl-check">
			{check.on && (
				<>
					<dt>公式ページを確認した日</dt>
					<dd>{formatDay(check.on)}</dd>
				</>
			)}
			<dt>どの募集の条件か</dt>
			<dd>{round}</dd>
			{check.sources.length > 0 && (
				<>
					<dt>確認したページ</dt>
					<dd>
						{check.sources.map((s, i) => (
							<Fragment key={s}>
								{i > 0 && "、"}
								<a href={s} target="_blank" rel="noopener noreferrer">
									{sourceLabel(s)}
								</a>
							</Fragment>
						))}
					</dd>
				</>
			)}
		</dl>
	);
}

/** 先に知っておくこと。データを受け取ったときだけ描く */
export function KnowBefore({ items }: { items: readonly AheadItem[] }) {
	return (
		<section>
			<h2 class="dtl-h2">先に知っておくこと</h2>
			{items.map((x) => (
				<div key={x.title} class="line dtl-fact">
					<span class="b">{x.title}</span>
					<span class="st">
						<span>{x.note}</span>
						{x.date && <span class="sub">{x.date}</span>}
					</span>
				</div>
			))}
		</section>
	);
}

/** 類似の採択事例。データを受け取ったときだけ描く。賞は「受賞・最終候補」と書く */
export function SimilarCases({ kind, cases, stale }: { kind: Program["kind"]; cases: readonly SimilarCase[]; stale: boolean }) {
	return (
		<section>
			<h2 class="dtl-h2">{kind === "賞" ? "類似の受賞・最終候補の事例" : "類似の採択事例"}</h2>
			{stale && <p class="sub dtl-stale">変更する前の団体の情報をもとに、AIが選んだ事例です。</p>}
			{cases.map((c) => (
				<div key={`${c.org}-${c.year}`} class="line st dtl-case">
					<div class="dtl-case-h">
						<span class="n">{c.org}</span>
						<span class="sub">
							{c.year}年 {c.result}
						</span>
					</div>
					<span>{c.what}</span>
					<span>
						<span class="sub">類似点　</span>
						{c.similarity}
					</span>
					{c.url && (
						<a href={c.url} target="_blank" rel="noopener noreferrer">
							公式ページを開く
						</a>
					)}
				</div>
			))}
		</section>
	);
}

function NotFound() {
	return (
		<main class="desk">
			<article class="paper">
				<h1>制度が見つかりません</h1>
				<p>
					「<a href="/search">制度を探す</a>」の一覧から選び直してください。
				</p>
			</article>
		</main>
	);
}
