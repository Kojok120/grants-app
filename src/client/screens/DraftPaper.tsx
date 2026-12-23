// できた下書きの目次 (左) と書類 (真ん中)。直した段落には、左の線と「修正した段落」の文字、変更前を見る・元に戻すボタンを付ける
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { Paragraph } from "../../shared/api.ts";
import { blankCounts, blockId, checklist, currentDraft, flagTexts, PLAN_NOTE, shown, sourcesOf, textParts, type HeadText, type StoredDraft, type Versioned } from "../../shared/draftDoc.ts";
import type { Verdict } from "../../shared/gate.ts";
import { NeedInput } from "../components/NeedInput.tsx";

const HEAD = "head";
const CHECK = "check";
const domId = (id: string): string => `dr-${id}`;
export const ASK_ID = "dr-ask";

/** その場所へ移る。焦点も移すので、キーボードや読み上げでもそこから続けられる */
export function goTo(id: string): void {
	const el = document.getElementById(domId(id));
	el?.scrollIntoView({ block: "start" });
	el?.focus({ preventScroll: true });
}

/** 本文。要入力の語は黄色で示す。【】は画面では見せないが、文字としては残し、コピーと印刷では出る */
export function DocText({ text }: { text: string }) {
	return (
		<>
			{textParts(text).map((p, i) =>
				p.blank ? (
					<span key={i} class={p.text.length <= 8 ? "dr-blank is-short" : "dr-blank"}>
						<span class="dr-br">【</span>
						{p.text}
						<span class="dr-br">】</span>
					</span>
				) : (
					p.text
				),
			)}
		</>
	);
}

const Need = ({ n }: { n: number }) =>
	n > 0 ? (
		<span class="dr-need" role="img" aria-label={`要入力 ${n}か所`}>
			{n}
		</span>
	) : (
		<span />
	);

export function Toc({ draft }: { draft: StoredDraft }) {
	const n = blankCounts(currentDraft(draft));
	const row = (id: string, no: string, label: string, count: number) => (
		<button key={id} type="button" onClick={() => goTo(id)}>
			<span>{no}</span>
			<span>{label}</span>
			<Need n={count} />
		</button>
	);
	return (
		<nav class="dr-toc" aria-label="目次">
			<div class="dr-toc-h">
				<span class="b">目次</span>
				{n.total > 0 && <span class="dr-need">要入力 {n.total}</span>}
			</div>
			<div class="dr-toc-list">
				{row(HEAD, "", "タイトル・サマリー", n.head)}
				{draft.sections.map((s, i) => row(s.key, String(i + 1), s.heading, n.sections[s.key]))}
				{row(CHECK, "", "提出前の確認事項", 0)}
			</div>
		</nav>
	);
}

interface PaperProps {
	draft: StoredDraft;
	verdict: Pick<Verdict, "ready" | "ask">;
	/** 書類の上に出す知らせ */
	notice: ComponentChildren;
	/** 書類の最後に置く「作り直す」 (知らせの中に出しているときは null) */
	again: ComponentChildren;
	/** 修正を待っているあいだ、元に戻すを止める */
	locked: boolean;
	onUndo: (id: string, undone: boolean) => void;
}

export function DraftPaper({ draft, verdict, notice, again, locked, onUndo }: PaperProps) {
	const edit = { locked, onUndo };
	return (
		<main class="desk dr-desk">
			<article class="dr-paper" tabIndex={-1} aria-label="応募書類の下書き">
				<div class="dr-notices">{notice}</div>
				<section id={domId(HEAD)} class="dr-head" tabIndex={-1} aria-label="タイトル・サマリー">
					<Head id="title" label="応募内容のタイトル" v={draft.title} cls="dr-h" {...edit} />
					<Head id="summary" label="応募内容のサマリー" v={draft.summary} cls="dr-doc" {...edit} />
				</section>
				{draft.sections.map((s, i) => (
					<section key={s.key} class="dr-sec">
						<h2 id={domId(s.key)} class="dr-h" tabIndex={-1}>
							{i + 1}　{s.heading}
						</h2>
						{s.blocks.map((b, j) => (
							<Block key={j} id={blockId(s.key, j)} v={b} cls="dr-doc" what="段落" {...edit}>
								{(p, acts) => <Under p={p} acts={acts} />}
							</Block>
						))}
					</section>
				))}
				<section class="dr-check">
					<h2 id={domId(CHECK)} tabIndex={-1}>
						提出前の確認事項
					</h2>
					<ul>
						{checklist(draft.notes, verdict).map((x) => (
							<li key={x.text}>
								{x.text}
								{x.ask && (
									<>
										<NeedInput keys={[x.ask]} /> <a href="/profile">団体の情報を入力</a>
									</>
								)}
							</li>
						))}
					</ul>
				</section>
				{again && (
					<div class="dr-re">
						<span class="sub">団体の情報をもとに、下書きを最初から作り直せます。</span>
						{again}
					</div>
				)}
			</article>
			{/* 幅が狭いとき、書類を読みながら修正の依頼へすぐ移れるようにする */}
			<div class="dr-jump">
				<button
					type="button"
					class="btn"
					onClick={() => {
						const el = document.getElementById(ASK_ID);
						el?.scrollIntoView({ block: "center" });
						el?.focus({ preventScroll: true });
					}}
				>
					修正を依頼する
				</button>
			</div>
		</main>
	);
}

interface EditProps {
	locked: boolean;
	onUndo: (id: string, undone: boolean) => void;
}

function Head({ id, label, v, cls, ...edit }: { id: "title" | "summary"; label: string; v: Versioned<HeadText>; cls: string } & EditProps) {
	return (
		<div>
			<div class="dr-lab">
				<span>{label}</span>
				<span>{[...(shown(v)?.text ?? "")].length}字</span>
			</div>
			<Block id={id} v={v} cls={cls} what={id === "title" ? "タイトル" : "サマリー"} {...edit}>
				{(p, acts) => (
					<>
						<Flags texts={flagTexts(p)} />
						{acts && <div class="dr-foot">{acts}</div>}
					</>
				)}
			</Block>
		</div>
	);
}

interface BlockProps<T> extends EditProps {
	id: string;
	v: Versioned<T>;
	cls: string;
	/** 直した所の呼び名 (段落・タイトル・サマリー) */
	what: string;
	/** 文の下に出すもの。acts は、変更前を見る・元に戻すボタン */
	children: (now: T, acts: ComponentChildren) => ComponentChildren;
}

/** 題・サマリー・段落の 1 つ。直した所なら、変更前を見る・元に戻す・修正後の文にするを付ける */
function Block<T extends { text: string }>({ id, v, cls, what, locked, onUndo, children }: BlockProps<T>) {
	const [open, setOpen] = useState(false);
	const now = shown(v);
	if (v.edit === null) return <div id={domId(id)}>{now && <><p class={cls}><DocText text={now.text} /></p>{children(now, null)}</>}</div>;
	const { before, undone } = v.edit;
	const showPrev = open && !undone && before !== null;
	const acts = (
		<div class="dr-acts">
			{!undone && before !== null && (
				<button key="show" type="button" class="dr-act" aria-expanded={open} onClick={() => setOpen(!open)}>
					{open ? "変更前を閉じる" : "変更前を表示"}
				</button>
			)}
			<button key="undo" type="button" class="dr-act" disabled={locked} onClick={() => onUndo(id, !undone)}>
				{undone ? "修正後の文にする" : "元に戻す"}
			</button>
		</div>
	);
	return (
		<div id={domId(id)} class="dr-chg" tabIndex={-1}>
			<div class="dr-tag">{undone ? (before === null ? `追加した${what}を取り消しました。` : "変更前の文に戻しました。") : before === null ? `追加した${what}` : `修正した${what}`}</div>
			{now && (
				<p class={cls}>
					<DocText text={now.text} />
				</p>
			)}
			{now ? children(now, acts) : <div class="dr-foot">{acts}</div>}
			{showPrev && (
				<div class="dr-prev">
					<div class="dr-tag">変更前</div>
					<p class="dr-doc">
						<DocText text={before.text} />
					</p>
				</div>
			)}
		</div>
	);
}

/** 段落の下: 出典・見つからないもの・AI の提案であること */
function Under({ p, acts }: { p: Paragraph; acts: ComponentChildren }) {
	const src = sourcesOf(p.quotes);
	return (
		<>
			<Flags texts={flagTexts(p.flags)} />
			{p.kind === "plan" && <div class="dr-tag">{PLAN_NOTE}</div>}
			{(src.length > 0 || acts) && (
				<div class="dr-foot">
					{src.length > 0 ? (
						<details class="dr-src">
							<summary>出典　{src.map((s) => s.label).join("、")}</summary>
							{src.map((s) => (
								<div key={s.label} class="dr-src-g">
									<div class="b">{s.label}</div>
									{s.quotes.map((q) => (
										<div key={q}>「{q}」</div>
									))}
								</div>
							))}
						</details>
					) : (
						<span />
					)}
					{acts}
				</div>
			)}
		</>
	);
}

const Flags = ({ texts }: { texts: readonly string[] }) =>
	texts.length > 0 ? (
		<div class="dr-flag">
			<span class="mark">要確認</span>
			<div>
				{texts.map((t) => (
					<div key={t}>{t}</div>
				))}
			</div>
		</div>
	) : null;
