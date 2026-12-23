// 判定に使う項目 1 つの入力欄。団体の情報の画面で、手で入力するときと、読み取った値を修正するときに使う。
// 値は入力のたびに onChange で返す (保存は呼ぶ側)。未入力は null
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { ANSWER_LABELS } from "../../shared/answers.ts";
import { jstToday } from "../../shared/catalog.ts";
import type { AnswerKey, Answers } from "../../shared/gate.ts";
import { composeYearMonth, legalFormOptions, monthOptions, parseCount, prefOptions, splitYearMonth, YES_NO, yearOptions } from "../profileForm.ts";
import "./AnswerField.css";

/** この画面での項目の名前。設立は、活動の開始と取り違えないよう登記の年月だと示す */
export const fieldLabel = (k: AnswerKey): string => (k === "founded" ? "設立年月（登記）" : ANSWER_LABELS[k]);

export const FIELD_HELP: Partial<Record<AnswerKey, string>> = {
	founded: "法人でない団体は、「活動を始めた時期」と同じ年月を入力してください。",
	can_advance_money: "助成金が支払われるまで、費用を団体で先に払えるか",
	members: "代表・役員・職員・ボランティアを含めた、活動に関わる人の数です。",
	employees: "給与を払っている職員の人数です。ボランティアは含みません。いない場合は0と入力してください。",
};

interface Props {
	k: AnswerKey;
	answers: Answers;
	/** この項目が判定に必要な制度の数。0 なら書かない */
	needed: number;
	onChange: (patch: Partial<Answers>) => void;
	/** 同じ項目の欄が 1 つの画面にいくつも出るときの、見分ける名前 (id の重なりを防ぐ) */
	scope?: string;
	/** 入力欄の下に足すもの (修正のときの出典とボタン) */
	children?: ComponentChildren;
}

export function AnswerField({ k, answers, needed, onChange, scope, children }: Props) {
	const id = scope ? `answer-${scope}-${k}` : `answer-${k}`;
	const help = FIELD_HELP[k];
	const helpId = help ? `${id}-help` : undefined;
	const label = fieldLabel(k);
	const grouped = k === "invested" || k === "can_advance_money" || k === "founded" || k === "active_since";
	const helpLine = help && (
		<div id={helpId} class="sub">
			{help}
		</div>
	);
	const below = k === "founded";
	return (
		<div class="af" role={grouped ? "group" : undefined} aria-labelledby={grouped ? `${id}-label` : undefined} aria-describedby={grouped ? helpId : undefined}>
			<div class="af-h">
				{grouped ? (
					<span id={`${id}-label`} class="b">
						{label}
					</span>
				) : (
					<label for={id} class="b">
						{label}
					</label>
				)}
				{needed > 0 && <span class="sub">{needed}制度の判定に必要</span>}
			</div>
			{!below && helpLine}
			<Control k={k} id={id} label={label} helpId={helpId} answers={answers} onChange={onChange} />
			{below && helpLine}
			{children}
		</div>
	);
}

type ControlProps = Pick<Props, "k" | "answers" | "onChange"> & { id: string; label: string; helpId: string | undefined };

function Control({ k, id, label, helpId, answers, onChange }: ControlProps) {
	switch (k) {
		case "legal_form":
			return <Select id={id} value={answers.legal_form} options={legalFormOptions(answers.legal_form)} placeholder="選択してください" onChange={(v) => onChange({ legal_form: v })} />;
		case "pref":
			return <Select id={id} value={answers.pref} options={prefOptions(answers.pref)} placeholder="都道府県を選択" onChange={(v) => onChange({ pref: v })} />;
		case "founded":
		case "active_since":
			return <YearMonth label={label} value={answers[k] ?? null} onChange={(v) => onChange({ [k]: v })} />;
		case "members":
		case "employees":
			return <Count id={id} helpId={helpId} value={answers[k] ?? null} onChange={(v) => onChange({ [k]: v })} />;
		case "invested":
		case "can_advance_money":
			return (
				<div class="af-opts">
					{YES_NO[k].map((text, i) => {
						const v = i === 0;
						const on = answers[k] === v;
						// 選んでいるものをもう一度押すと未入力に戻る
						return (
							<button key={text} type="button" aria-pressed={on ? "true" : "false"} onClick={() => onChange({ [k]: on ? null : v })}>
								{text}
							</button>
						);
					})}
				</div>
			);
	}
}

interface SelectProps {
	id: string;
	value: string | null | undefined;
	options: readonly string[];
	placeholder: string;
	onChange: (v: string | null) => void;
}

function Select({ id, value, options, placeholder, onChange }: SelectProps) {
	return (
		<select id={id} class="af-select" value={value ?? ""} onChange={(e) => onChange(e.currentTarget.value || null)}>
			<option value="">{placeholder}</option>
			{options.map((o) => (
				<option key={o} value={o}>
					{o}
				</option>
			))}
		</select>
	);
}

/** 年と月。両方がそろうまで未入力のままにし、選びかけの年か月はここで持つ */
function YearMonth({ label, value, onChange }: { label: string; value: string | null; onChange: (v: string | null) => void }) {
	const today = jstToday(new Date()).iso;
	const [part, setPart] = useState(() => splitYearMonth(value));
	// 外から値が変わったとき (元に戻す) だけ合わせる。選びかけは未入力 (null) と同じなので消えない
	useEffect(() => {
		if (composeYearMonth(part.year, part.month, today) !== value) setPart(splitYearMonth(value));
	}, [value]);
	const pick = (year: string, picked: string) => {
		const month = monthOptions(year, today).includes(picked) ? picked : "";
		setPart({ year, month });
		onChange(composeYearMonth(year, month, today));
	};
	return (
		<div class="af-ym">
			<select aria-label={`${label}の年`} value={part.year} onChange={(e) => pick(e.currentTarget.value, part.month)}>
				<option value="">年を選択</option>
				{yearOptions(today, part.year).map((y) => (
					<option key={y} value={y}>
						{y}年
					</option>
				))}
			</select>
			<select aria-label={`${label}の月`} value={part.month} onChange={(e) => pick(part.year, e.currentTarget.value)}>
				<option value="">月を選択</option>
				{monthOptions(part.year, today).map((m) => (
					<option key={m} value={m}>
						{Number(m)}月
					</option>
				))}
			</select>
		</div>
	);
}

const countText = (v: number | null): string => (v === null ? "" : String(v));

/** 人数。打った文字はそのまま持ち (日本語入力の変換中も書き換えない)、数として読めた値だけを返す。読めなければ未入力にする */
function Count({ id, helpId, value, onChange }: { id: string; helpId: string | undefined; value: number | null; onChange: (v: number | null) => void }) {
	const [text, setText] = useState(() => countText(value));
	const [wrong, setWrong] = useState(false);
	const errorId = `${id}-error`;
	const read = (s: string): number | null => {
		const r = parseCount(s);
		return r.ok ? r.value : null;
	};
	// 外から値が変わったとき (元に戻す) だけ合わせる
	useEffect(() => {
		if (read(text) === value) return;
		setText(countText(value));
		setWrong(false);
	}, [value]);
	return (
		<>
			<div class="af-count">
				<input
					id={id}
					type="text"
					inputMode="numeric"
					autocomplete="off"
					value={text}
					aria-invalid={wrong}
					aria-describedby={[helpId, wrong ? errorId : undefined].filter(Boolean).join(" ") || undefined}
					onInput={(e) => {
						const s = e.currentTarget.value;
						setText(s);
						if (parseCount(s).ok) setWrong(false);
						onChange(read(s));
					}}
					onBlur={() => {
						const r = parseCount(text);
						setWrong(!r.ok);
						if (r.ok) setText(countText(r.value));
					}}
				/>
				<span>人</span>
			</div>
			{wrong && (
				<div id={errorId} class="af-error" role="alert">
					人数は、数字で入力してください（例：8）。
				</div>
			)}
		</>
	);
}
