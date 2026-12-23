// 右の欄「下書きの精度を高める」: 修正の依頼と返事。
// 添付した資料は文字だけを取り出し (attachments.ts)、つないで修正の要求の material に入れる。上限を超えるときは、どこまで使うかを送る前に示す
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { LIMITS, type DraftPreview } from "../../shared/api.ts";
import { changedPlaces, currentDraft, firstQuestions, hasFlags, type DraftTurn, type StoredDraft } from "../../shared/draftDoc.ts";
import { joinMaterial, MATERIAL_ONLY, type Material } from "../../shared/material.ts";
import { REFLECT } from "../../shared/prep.ts";
import type { Attachments, AttachState } from "../attachments.ts";
import type { CallState } from "../call.ts";
import { DRAFT_KEPT, draftErrorText } from "../callErrors.ts";
import { Announce, Elapsed, Spinner } from "../components/Wait.tsx";
import { reviseStage } from "../draftWait.ts";
import type { ReviseReq } from "../jobs.ts";
import { AttachButton, Failures, Files } from "./DraftFiles.tsx";
import { ASK_ID, goTo } from "./DraftPaper.tsx";

const HEADING = "下書きの精度を高める";
const FLAG_NOTE = "「要確認」の印が付いた文は、内容が合っているか確かめてください。";
/** おすすめの画面から始めた修正の中止・失敗に添える。入力欄に戻す文が無く、ここからはやり直せない */
const REFLECT_AGAIN = `もう一度反映するときは、「おすすめの制度」の画面で「${REFLECT}」を押してください。`;
const CHIPS = [
	{ label: "簡潔にする", text: "簡潔にしてください" },
	{ label: "平易な表現にする", text: "平易な表現にしてください" },
	{ label: "制度のねらいに合わせる", text: "制度のねらいに合わせてください" },
];

interface ChatProps {
	draft: StoredDraft;
	/** req は送ったもの。待つあいだ表示し、中止・失敗のときに入力欄へ戻す */
	run: { state: CallState<DraftPreview>; req: ReviseReq | null; cancel: () => void };
	text: string;
	onText: (text: string) => void;
	/** 修正を頼めない (制度がデータから無くなった) */
	disabled: boolean;
	attached: Attachments & AttachState;
	onSend: (request: Pick<ReviseReq, "instruction" | "material" | "typed" | "items">) => void;
}

export function DraftChat({ draft, run, text, onText, disabled, attached, onSend }: ChatProps) {
	const { state, req } = run;
	const running = state.status === "running";
	const input = useRef<HTMLTextAreaElement>(null);
	const pending = useRef<HTMLDivElement>(null);
	const log = useRef<HTMLDivElement>(null);
	const [answered, setAnswered] = useState(false);
	// ほかの画面を見ているあいだに失敗していたら、戻ったときに、送ったものを入力欄へ戻す
	const was = useRef<CallState<DraftPreview>["status"]>(state.status === "failed" ? "running" : state.status);

	const { items } = attached;
	const reading = items.some((x) => x.read === null);
	const materials = items.flatMap((x): Material[] => (x.read ? [{ name: x.name, text: x.read.text }] : []));
	const joined = useMemo(() => joinMaterial(materials), [items]);

	const send = () => {
		// 変換中に送信を押しても、確定した文を送る
		const typed = (input.current?.value ?? text).trim();
		if (running || reading) return;
		if (typed === "" && items.length === 0) {
			input.current?.focus();
			return;
		}
		const instruction = typed || MATERIAL_ONLY;
		setAnswered(false);
		onText("");
		attached.clear();
		onSend({ instruction, material: items.length > 0 ? joined.text : undefined, typed, items });
	};

	useEffect(() => {
		if (was.current === state.status) return;
		const before = was.current;
		was.current = state.status;
		if (state.status === "running") {
			pending.current?.focus({ preventScroll: true });
			return;
		}
		if (before !== "running") return;
		const done = state.status === "idle" && !state.cancelled;
		if (done) setAnswered(true);
		else if (req) {
			onText(req.typed);
			attached.restore(req.items);
		}
		// 待つあいだに書類の側へ移っていれば、焦点を動かさない
		const active = document.activeElement;
		if (active !== null && active !== document.body) return;
		(done ? log.current?.querySelector<HTMLElement>(".dr-turn:last-of-type .dr-ans") : input.current)?.focus({ preventScroll: true });
	}, [state]);

	const failed = state.status === "failed" ? draftErrorText(state.error) : null;
	const cancelled = state.status === "idle" && state.cancelled;
	const again = req?.reflects ? REFLECT_AGAIN : "";
	const questions = firstQuestions(draft);
	const flagged = hasFlags(currentDraft(draft));
	return (
		<aside class="dr-ai" aria-label={HEADING}>
			<Announce text={running ? reviseStage(state.progress) : answered ? "修正の返事が届きました" : ""} />
			<div class="dr-ai-h">
				<h2>{HEADING}</h2>
				<p>黄色の所に入れる情報や、直したいことを入力してください。資料も添付できます。</p>
			</div>
			<div class="dr-log">
				<div class="dr-log-in" ref={log}>
					<div class="dr-ans">
						{draft.createdBlanks > 0 ? (
							<span>
								下書きを作成しました。情報が不足している{draft.createdBlanks}か所を、<span class="dr-blank">黄色</span>で示しています。{flagged && FLAG_NOTE}
							</span>
						) : (
							<span>下書きを作成しました。情報が不足している所はありません。内容に誤りがないか、ご確認ください。{flagged && FLAG_NOTE}</span>
						)}
						{questions.length > 0 && (
							<>
								<span class="b">
									まず、次のことを教えてください。下書きに書き加えます。
									{draft.createdBlanks > 0 && "残りの黄色の所は、ここで伝えるか、Word形式でダウンロードした後に書き込んでください。"}
								</span>
								<ul>
									{questions.map((q) => (
										<li key={q}>{q}</li>
									))}
								</ul>
							</>
						)}
					</div>
					{draft.turns.map((t, i) => (
						<Turn key={i} draft={draft} turn={t} last={i === draft.turns.length - 1 && !running} />
					))}
					{running && req && (
						<div class="dr-turn">
							<Mine text={req.instruction} files={req.items.map((x) => x.name)} />
							<div class="dr-pend" ref={pending} tabIndex={-1}>
								<Spinner />
								<div class="st">
									<strong>修正しています</strong>
									<span class="sub">
										{reviseStage(state.progress)}（経過 <Elapsed startedAt={state.startedAt} />）
									</span>
									<span class="sub">数秒〜1分ほどかかります。ほかの画面を見ていても、修正は続きます。このタブを閉じるか、ページを再読み込みすると、修正は中止されます。</span>
								</div>
								<button type="button" class="btn btn2 dr-small" onClick={run.cancel}>
									中止する
								</button>
							</div>
						</div>
					)}
				</div>
			</div>
			<div class="dr-ask">
				{failed && (
					<div class="dr-notice" role="alert">
						<div>
							<strong>{failed.what}</strong>
							{failed.next}
							{DRAFT_KEPT}
							{again}
						</div>
					</div>
				)}
				{cancelled && (
					<div class="dr-notice" role="status">
						<div>
							<strong>修正を中止しました。</strong>下書きは変わっていません。
							{again}
						</div>
					</div>
				)}
				<div class="dr-chips">
					{CHIPS.map((c) => (
						<button
							key={c.label}
							type="button"
							class="dr-act"
							disabled={running || disabled}
							onClick={() => {
								// 書きかけの文を消さずに、後ろに足す
								onText(text.trim() === "" ? c.text : `${text.trimEnd()}\n${c.text}`);
								input.current?.focus();
							}}
						>
							{c.label}
						</button>
					))}
				</div>
				<Failures failures={attached.failures} />
				<div class={running || disabled ? "dr-box is-off" : "dr-box"}>
					<Files items={items} uses={joined.uses} onRemove={attached.remove} />
					<textarea
						id={ASK_ID}
						ref={input}
						aria-label="修正したい内容"
						rows={3}
						maxLength={LIMITS.instruction}
						disabled={running || disabled}
						placeholder={disabled ? "この制度の下書きは修正できません" : running ? "修正が終わると、次の依頼を入力できます" : items.length > 0 ? "例：添付した見積書をもとに、資金の使い道を書いてください（空欄のままでも送信できます）" : "例：冷蔵庫の見積額は28万円です。資金の使い道に書いてください"}
						value={text}
						onInput={(e) => onText(e.currentTarget.value)}
					/>
					<div class="dr-send">
						<AttachButton disabled={running || disabled} onPick={attached.add} />
						<button type="button" class="btn dr-small" disabled={running || disabled || reading} onClick={send}>
							送信
						</button>
					</div>
				</div>
				<p class="sub dr-attach-note">
					PDF、Word（.docx）、テキスト、CSVを添付できます。ファイルは保存せず、取り出した文字だけをAIに送ります。個人の名前や連絡先は、消してから添付することをおすすめします。
				</p>
			</div>
		</aside>
	);
}

/** 送った依頼。資料を添付したときは、その名前を上に出す */
const Mine = ({ text, files }: { text: string; files: readonly string[] }) => (
	<div class="dr-me">
		{files.map((f, i) => (
			<div key={i} class="dr-me-f">
				{f}
			</div>
		))}
		<div>{text}</div>
	</div>
);

/** 1 往復。次に聞くこと (ask) は、最後の返事にだけ出す */
function Turn({ draft, turn, last }: { draft: StoredDraft; turn: DraftTurn; last: boolean }) {
	const places = changedPlaces(draft, turn);
	return (
		<div class="dr-turn">
			<Mine text={turn.instruction} files={turn.files ?? []} />
			<div class="dr-ans" tabIndex={-1}>
				{turn.reply && <span>{turn.reply}</span>}
				{places.length === 0 && <span class="sub">下書きの文は変わっていません。</span>}
				{places.map((p) => (
					<button key={p.id} type="button" class="dr-act" onClick={() => goTo(p.id)}>
						{places.length === 1 ? "修正箇所を表示" : `修正箇所を表示：${p.label}`}
					</button>
				))}
				{last && turn.ask && <span class="b">{turn.ask}</span>}
			</div>
		</div>
	);
}

/** 作っている途中の右の欄 (まだ依頼できない) */
export function WaitingChat() {
	return (
		<aside class="dr-ai is-wait" aria-label={HEADING}>
			<div class="dr-ai-h">
				<h2>{HEADING}</h2>
				<p>下書きができると、修正の依頼ができます。</p>
			</div>
			<div class="dr-log" />
			<div class="dr-ask">
				<div class="dr-box is-off">
					<textarea aria-label="修正したい内容" rows={3} disabled placeholder="下書きの作成中です" />
					<div class="dr-send">
						<button type="button" class="btn dr-small" disabled>
							送信
						</button>
					</div>
				</div>
			</div>
		</aside>
	);
}
