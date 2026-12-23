// おすすめの画面の「応募までに準備すること」。
// 黄色の所 (AI が挙げた準備すること・応募できるかの判定に使う項目) に、その場で書き込む。
// - 準備することに書いた内容は、入力のたびに保存する (prep.ts)。下書きがあれば、「入力を下書きに反映する」を押すまで下書きには入らない
// - 判定の項目の答えは、欄を閉じるまで預かる (pendingAnswers.ts)。閉じた後も、この画面にいるあいだは「修正」で直せる
import type { ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import { ANSWER_KEYS, ANSWER_LABELS } from "../../shared/answers.ts";
import { LIMITS } from "../../shared/api.ts";
import type { AnswerKey } from "../../shared/gate.ts";
import type { PlanItem } from "../../shared/plan.ts";
import { isWritten, prepChanges, prepNote, prepRows, REFLECT_PARTS, type PrepEntry } from "../../shared/prep.ts";
import type { Profile } from "../../shared/profile.ts";
import { AnswerField } from "../components/AnswerField.tsx";
import { useEditor } from "../components/useEditor.ts";
import { useDraft } from "../drafts.ts";
import { reflectPrep, useDraftBusy } from "../jobs.ts";
import { commitAnswers, holdAnswers, usePendingAnswers } from "../pendingAnswers.ts";
import { isMyDraft, savePrep, usePrep } from "../prep.ts";
import { answerText } from "../profileForm.ts";
import { href, navigate } from "../router.ts";
import { getProfile } from "../store.ts";

export interface Needs {
	profile: Profile;
	programId: string;
	/** 判定に使う項目 */
	answers: AnswerKey[];
	/** 準備することのうち、書き込む欄を付けるもの */
	prep: PrepEntry[];
	/** 準備することのうち、箇条書きのままにするもの (次回の募集に向けて準備する制度の表) */
	plain: string[];
	/** 並べるものが無い */
	empty: boolean;
	note: string;
	saved: boolean;
	/** まだ下書きに反映していない入力があれば、反映するボタンに要るもの */
	reflect: { busy: boolean; start: () => void } | null;
	openAnswer: (k: AnswerKey) => void;
	openPrep: (item: string) => void;
}

const add = <T,>(x: T) => (xs: readonly T[]): readonly T[] => (xs.includes(x) ? xs : [...xs, x]);

/** 1 つの制度の「応募までに準備すること」。bullets なら、まだ書いていない準備することは箇条書きのままにする */
export function useNeeds(profile: Profile, { pick, program, ask, canDraft }: PlanItem, hasDraft: boolean, bullets = false): Needs {
	const programId = program.id;
	const { entries, saved } = usePrep(profile, programId);
	// この画面で開いた項目。答えて判定が決まっても、書いた内容を空にしても、離れるまで消さない
	const [keys, setKeys] = useState<readonly AnswerKey[]>([]);
	const [items, setItems] = useState<readonly string[]>([]);
	const stored = useDraft(profile, programId);
	const busy = useDraftBusy(profile, programId);
	const rows = prepRows(pick.lacking, entries, items);
	const prep = bullets ? rows.filter((r) => isWritten(r) || items.includes(r.item)) : rows;
	const plain = rows.filter((r) => !prep.includes(r)).map((r) => r.item);
	const answers = ANSWER_KEYS.filter((k) => ask.includes(k) || keys.includes(k));
	const mine = stored.status !== "ready" || isMyDraft(profile, stored.draft);
	const draft = stored.status === "ready" && mine ? stored.draft : null;
	const start = () => {
		if (draft === null) return;
		commitAnswers();
		reflectPrep(getProfile(), draft);
		navigate(href({ name: "draft", id: programId }));
	};
	return {
		profile,
		programId,
		answers,
		prep,
		plain,
		empty: answers.length + rows.length === 0,
		note: prepNote({ hasDraft, mine, canDraft, creating: busy === "create" }),
		saved,
		reflect: draft !== null && prepChanges(entries, draft.prep ?? []).length > 0 ? { busy: busy !== null, start } : null,
		openAnswer: (k) => setKeys(add(k)),
		openPrep: (item) => setItems(add(item)),
	};
}

export function NeedList({ needs }: { needs: Needs }) {
	return (
		<>
			{needs.answers.map((k) => (
				<AnswerNeed key={k} k={k} needs={needs} />
			))}
			{needs.prep.map((e) => (
				<PrepNeed key={e.item} entry={e} needs={needs} />
			))}
		</>
	);
}

/** 「入力を下書きに反映する」。その制度の作成か修正が動いているあいだは押せない */
export const ReflectButton = ({ reflect }: { reflect: NonNullable<Needs["reflect"]> }) => (
	<button type="button" class="btn" disabled={reflect.busy} onClick={reflect.start}>
		<span class="pl-put">
			{REFLECT_PARTS[0]}
			<wbr />
			{REFLECT_PARTS[1]}
		</span>
	</button>
);

const INPUT = "textarea,select,input,.af-opts button";
const OPENER = ".pl-in";

interface RowProps {
	/** 項目の文 */
	name: string;
	/** まだ書いていないときの黄色の文 */
	mark: string;
	/** 書いた内容。無ければ null */
	value: string | null;
	onOpen: () => void;
	onClose?: () => void;
	/** 開いたときの欄。close は「閉じる」のボタン */
	children: (close: ComponentChildren) => ComponentChildren;
}

function Need({ name, mark, value, onOpen, onClose, children }: RowProps) {
	const { open, setOpen, box } = useEditor(INPUT, OPENER);
	if (open) {
		return (
			<div class="pl-need is-open" ref={box}>
				{children(
					<button
						type="button"
						class="pl-in"
						aria-label={`${name}の入力を閉じる`}
						onClick={() => {
							setOpen(false);
							onClose?.();
						}}
					>
						閉じる
					</button>,
				)}
			</div>
		);
	}
	const label = value === null ? "入力" : "修正";
	return (
		<div class="pl-need" ref={box}>
			{value === null ? (
				<span>
					<span class="mark">{mark}</span>
				</span>
			) : (
				<span class="st">
					<span class="sub">{name}</span>
					<span class="pl-text">{value}</span>
				</span>
			)}
			<button
				type="button"
				class="pl-in"
				aria-label={`${name}を${label}`}
				onClick={() => {
					onOpen();
					setOpen(true);
				}}
			>
				{label}
			</button>
		</div>
	);
}

/** AI が挙げた、準備すること 1 つ */
function PrepNeed({ entry: { item, text }, needs }: { entry: PrepEntry; needs: Needs }) {
	const id = useId();
	const written = isWritten({ text });
	return (
		<Need name={item} mark={item} value={written ? text.trim() : null} onOpen={() => needs.openPrep(item)}>
			{(close) => (
				<>
					<label for={id} class="b">
						{item}
					</label>
					<textarea id={id} rows={3} maxLength={LIMITS.prepText} aria-describedby={`${id}-note`} value={text} onInput={(e) => savePrep(needs.profile, needs.programId, item, e.currentTarget.value)} />
					<div id={`${id}-note`} class="sub">
						{needs.note}
					</div>
					{!needs.saved && (
						<div role="alert">
							<strong>入力した内容を、ブラウザに保存できませんでした。</strong>このページを閉じるか再読み込みすると、消えます。必要な文は、コピーして別の場所に残してください。
						</div>
					)}
					{close}
				</>
			)}
		</Need>
	);
}

/** 応募できるかの判定に使う項目 1 つ */
function AnswerNeed({ k, needs }: { k: AnswerKey; needs: Needs }) {
	const label = ANSWER_LABELS[k];
	const answers = usePendingAnswers(needs.profile.answers);
	const typed = k === "members" || k === "employees";
	return (
		<Need name={label} mark={`要入力：${label}`} value={answerText(k, needs.profile.answers[k])} onOpen={() => needs.openAnswer(k)} onClose={() => commitAnswers(k)}>
			{(close) => (
				<AnswerField k={k} answers={answers} needed={0} scope={needs.programId} onChange={holdAnswers}>
					<div class="sub">{typed ? "入力した" : "選んだ"}内容は「団体の情報」にも保存されます。</div>
					{close}
				</AnswerField>
			)}
		</Need>
	);
}
