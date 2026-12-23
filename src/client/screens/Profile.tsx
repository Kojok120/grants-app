// 団体の情報 (/profile)。見本かホームページから読み取った団体と、手で入力する団体で、右の欄が変わる。
// 入力はそのまま保存し (store.ts)、右の判定の件数は入力のたびに programs.json から計算し直す
import type { ComponentChildren } from "preact";
import { useEffect, useId, useMemo, useState } from "preact/hooks";
import { ANSWER_KEYS } from "../../shared/answers.ts";
import { LIMITS, type ReadHpResponse } from "../../shared/api.ts";
import { countByStatus, jstToday, judgeAll, neededCounts } from "../../shared/catalog.ts";
import type { AnswerKey, Answers } from "../../shared/gate.ts";
import {
	ACTIVITIES_INPUT_MAX,
	canRank,
	EDIT_MAX,
	editTrack,
	editWork,
	hpAnswer,
	isTooLong,
	trackText,
	workEdits,
	workName,
	workWhat,
	type Profile as Org,
	type Work,
} from "../../shared/profile.ts";
import { AnswerField, FIELD_HELP, fieldLabel } from "../components/AnswerField.tsx";
import { useEditor } from "../components/useEditor.ts";
import { PROGRAMS } from "../data.ts";
import { useHpResult } from "../hpResult.ts";
import { hostOf } from "../hpWait.ts";
import { hpJob } from "../jobs.ts";
import { requestPlan } from "../planRequest.ts";
import { answerText, editedNote, FIELD_ORDER, originOf, placeText } from "../profileForm.ts";
import { isPlainClick } from "../router.ts";
import { patchProfile, updateAnswers, useProfile } from "../store.ts";
import "./Profile.css";

type Needed = Record<AnswerKey, number>;

export function Profile() {
	const org = useProfile();
	const hp = useHpResult(org);
	// 読み取った内容はこの画面に出ているので、離れるときに、読み取りが終わった知らせを片づける
	useEffect(() => hpJob.seen, []);
	// 見本の読み取り結果を読み込むあいだ (一瞬) は、手で入力する形を見せない
	if (hp.status === "loading") {
		return (
			<main class="desk" aria-busy="true">
				<article class="paper">
					<h1>{org.orgName ?? "団体の情報"}</h1>
				</article>
			</main>
		);
	}
	// 見本と自分の団体、読み取ったホームページが替わったら、開いている修正の欄や入力の途中を持ち越さない
	return <Form key={`${org.source} ${org.hpUrl ?? ""}`} org={org} read={hp.status === "ready" ? { url: hp.url, res: hp.readHp } : null} />;
}

interface Read {
	url: string;
	res: ReadHpResponse;
}

function Form({ org, read }: { org: Org; read: Read | null }) {
	const today = jstToday(new Date());
	const count = useMemo(() => countByStatus(judgeAll(PROGRAMS, org.answers, today)), [org.answers, today.iso]);
	const needed = useMemo(() => neededCounts(PROGRAMS, org.answers, today), [org.answers, today.iso]);
	return (
		<div class="cols">
			<main class="desk">
				<article class="paper">
					{read ? (
						<OrgName org={org} read={read.res.fields.orgName}>
							<div class="sub">
								{placeText(org, read.res.fields) && `${placeText(org, read.res.fields)}　`}出典：{hostOf(read.url)}（{read.res.pages.length}ページを読み取り）
							</div>
						</OrgName>
					) : (
						<h1>団体の情報</h1>
					)}
					<Texts org={org} read={read} />
					{org.works.length > 0 && <Works org={org} read={read} />}
					{read && read.res.track.length > 0 && <Track org={org} items={read.res.track} />}
					<p class="sub pf-private">入力した内容は、このブラウザにだけ保存します。サーバーには保存しないため、別のパソコンやスマホでは表示されません。</p>
				</article>
			</main>
			<aside class="panel pf-panel" aria-label="判定に使う項目">
				<div class="scroll">
					<h2>応募できるかの判定に使う項目</h2>
					{read ? <ReadAnswers org={org} fields={read.res.fields} needed={needed} /> : <BlankAnswers org={org} needed={needed} />}
				</div>
				<div class="foot">
					<div class="sub">{PROGRAMS.length}制度の判定結果</div>
					<div class="pf-bar" aria-hidden="true">
						<span class="is-match" style={{ flexGrow: count.match }} />
						<span class="is-undecided" style={{ flexGrow: count.undecided }} />
						<span class="is-advance" style={{ flexGrow: count.advance }} />
						<span class="is-excluded" style={{ flexGrow: count.excluded }} />
					</div>
					<div class={count.advance > 0 ? "pf-counts is-four" : "pf-counts"}>
						<span>
							条件に合う <strong>{count.match}</strong>
						</span>
						<span>
							未判定 <strong>{count.undecided}</strong>
						</span>
						{count.advance > 0 && (
							<span>
								立て替えが必要 <strong>{count.advance}</strong>
							</span>
						)}
						<span>
							対象外 <strong>{count.excluded}</strong>
						</span>
					</div>
					{canRank(org) ? (
						<a class="btn pf-go" href="/plan" onClick={(e) => isPlainClick(e) && requestPlan()}>
							おすすめの制度を見る
						</a>
					) : (
						<>
							<button type="button" class="btn pf-go is-off" disabled>
								おすすめの制度を見る
							</button>
							<p class="sub pf-why">事業の内容か、助成金を使いたい費用を入力すると、おすすめの制度を見られます。</p>
						</>
					)}
				</div>
			</aside>
		</div>
	);
}

/** 団体名 (手で入力するときと、読み取れなかったとき)・事業の内容・使いたい費用 */
function Texts({ org, read }: { org: Org; read: Read | null }) {
	const usage = "制度を選ぶときと、応募書類の下書きを作るときに使います。";
	return (
		<section class="pf-texts">
			{read && (
				<div>
					<h2>事業の内容と、助成金を使いたい費用</h2>
					<p class="sub pf-note">AIがホームページをもとに作成しました。{usage}違っている所は直してください。</p>
				</div>
			)}
			{(!read || read.res.fields.orgName === null) && (
				<div class="pf-fld">
					<label for="org" class="b">
						団体名
					</label>
					<input
						id="org"
						type="text"
						autocomplete="organization"
						maxLength={LIMITS.orgName}
						placeholder="例：NPO法人よりみち食堂ネット"
						value={org.orgName ?? ""}
						onInput={(e) => patchProfile({ orgName: e.currentTarget.value || null })}
					/>
				</div>
			)}
			<div class="pf-fld">
				<label for="acts" class="b">
					事業の内容
				</label>
				{!read && (
					<span id="acts-help" class="sub">
						誰のどのような困りごとに対して、何をしているかを書いてください。
					</span>
				)}
				<textarea
					id="acts"
					rows={read ? 4 : 5}
					maxLength={ACTIVITIES_INPUT_MAX}
					aria-describedby={read ? undefined : "acts-help"}
					placeholder="例：倉敷市で、学校帰りや休みの日に立ち寄れる場所がない子どものために、公民館で月2回のこども食堂と、週1回の中学生の学習支援を開いています。"
					value={org.activities}
					onInput={(e) => patchProfile({ activities: e.currentTarget.value })}
				/>
			</div>
			<div class="pf-fld">
				<label for="need" class="b">
					助成金を使いたい費用
				</label>
				<textarea
					id="need"
					rows={read ? 2 : 3}
					maxLength={LIMITS.need}
					placeholder="例：食材を保存する冷蔵庫、学習支援の教材、ボランティアの交通費"
					value={org.need}
					onInput={(e) => patchProfile({ need: e.currentTarget.value })}
				/>
			</div>
			{!read && <p class="sub pf-private">事業の内容と助成金を使いたい費用は、AIが{usage}</p>}
		</section>
	);
}

/** 空にできない欄。空白だけのあいだは、打ったままを画面にだけ持つ (保存する側は、読み取った文に戻す) */
function useRequired(value: string, save: (v: string) => void) {
	const [blank, setBlank] = useState<string | null>(null);
	return {
		value: blank ?? value,
		isBlank: blank !== null,
		onInput: (v: string) => {
			setBlank(v.trim() === "" ? v : null);
			save(v);
		},
		clear: () => setBlank(null),
	};
}

/** 読み取った文を直す欄 1 つ */
function TextField({ label, value, max, multi = false, onInput }: { label: string; value: string; max: number; multi?: boolean; onInput: (v: string) => void }) {
	const id = useId();
	const props = { id, maxLength: max, value, onInput: (e: { currentTarget: { value: string } }) => onInput(e.currentTarget.value) };
	return (
		<div class="pf-fld">
			<label for={id} class="sub">
				{label}
			</label>
			{multi ? <textarea rows={2} {...props} /> : <input type="text" {...props} />}
			{isTooLong(value, max) && <span class="sub">{max}字以内で入力してください。超えた分は、おすすめの制度選びや応募書類の下書きに使われません。</span>}
		</div>
	);
}

interface EditFieldsProps {
	/** 直しているものの名前 (読み上げ用) */
	name: string;
	/** 出典か、修正済みの文 */
	source: string | null;
	/** 空にできない欄が空 */
	isBlank: boolean;
	onClose: () => void;
	/** 直した所が無ければ null */
	onRestore: (() => void) | null;
	children: ComponentChildren;
}

/** 開いた欄。入力欄 (children) の下に、出典と「閉じる」「元に戻す」を並べる */
function EditFields({ name, source, isBlank, onClose, onRestore, children }: EditFieldsProps) {
	return (
		<div class="pf-fields">
			{children}
			{source && <div class="sub pf-from">{source}</div>}
			<div class="sub">{isBlank ? "空欄のときは、ホームページから読み取ったものを使います。" : "入力した内容は自動で保存されます。"}</div>
			<div class="pf-acts">
				<button type="button" class="pf-link" aria-label={`${name}の修正を閉じる`} onClick={onClose}>
					閉じる
				</button>
				{onRestore && (
					<button type="button" class="pf-link" aria-label={`${name}を元に戻す`} onClick={onRestore}>
						元に戻す
					</button>
				)}
			</div>
		</div>
	);
}

/** 欄を開くボタン */
const OPENER = ".pf-edit";
const TEXT_INPUT = ".pf-fields input,.pf-fields textarea";
const EditButton = ({ name, onClick }: { name: string; onClick: () => void }) => (
	<button type="button" class="pf-link pf-edit" aria-label={`${name}を修正`} onClick={onClick}>
		修正
	</button>
);

/** 見出しの団体名と、その下の所在地・出典。ホームページから読み取った団体名は「修正」で直せる */
function OrgName({ org, read, children }: { org: Org; read: Read["res"]["fields"]["orgName"]; children: ComponentChildren }) {
	const { open, setOpen, box, focusOn } = useEditor(TEXT_INPUT, OPENER);
	const found = read?.value ?? "";
	const save = (v: string) => patchProfile({ orgName: v.trim() === "" ? found : v });
	const field = useRequired(org.orgName ?? found, save);
	const title = <h1>{org.orgName ?? "団体の情報"}</h1>;
	if (read === null) {
		return (
			<div>
				{title}
				{children}
			</div>
		);
	}
	const edited = (org.orgName ?? found).trim() !== found.trim();
	const note = editedNote({ name: edited && found });
	const close = () => {
		field.clear();
		setOpen(false);
	};
	const restore = () => {
		field.clear();
		save(found);
		focusOn(TEXT_INPUT);
	};
	return (
		<div ref={box}>
			<div class="pf-head">
				{title}
				{!open && <EditButton name="団体名" onClick={() => setOpen(true)} />}
			</div>
			{children}
			{!open && note && <div class="sub">{note}</div>}
			{open && (
				<EditFields name="団体名" source={note ?? `出典「${read.quote}」`} isBlank={field.isBlank} onClose={close} onRestore={edited || field.isBlank ? restore : null}>
					<TextField label="団体名" value={field.value} max={LIMITS.orgName} onInput={field.onInput} />
				</EditFields>
			)}
		</div>
	);
}

function Works({ org, read }: { org: Org; read: Read | null }) {
	return (
		<section>
			<h2>応募の対象にする事業</h2>
			<p class="sub pf-note">応募に使わない事業は、チェックを外してください。</p>
			<div class="pf-list">
				{org.works.map((w, i) => {
					const found = read?.res.activities[i];
					return <WorkRow key={i} w={w} quote={found?.name === w.name ? found.quote : null} onChange={(next) => patchProfile({ works: org.works.map((x, n) => (n === i ? next : x)) })} />;
				})}
			</div>
			{!org.works.some((w) => w.target) && <p class="pf-none">事業が1つもチェックされていません。このまま進むと、AIは上の「事業の内容」の文だけをもとに制度を選び、下書きを作ります。</p>}
		</section>
	);
}

/** 事業 1 件。チェックを押す所 (label) の中に、「修正」と入力欄を入れない */
function WorkRow({ w, quote, onChange }: { w: Work; quote: string | null; onChange: (next: Work) => void }) {
	const { open, setOpen, box, focusOn } = useEditor(TEXT_INPUT, OPENER);
	const field = useRequired(w.edited?.name ?? w.name, (name) => onChange(editWork(w, { name })));
	const name = workName(w);
	const edits = workEdits(w);
	const note = editedNote({ name: edits.name && w.name, text: edits.what && w.what });
	const check = <input type="checkbox" checked={w.target} onChange={(e) => onChange({ ...w, target: e.currentTarget.checked })} />;
	if (open) {
		const close = () => {
			field.clear();
			setOpen(false);
		};
		const restore = () => {
			field.clear();
			onChange(editWork(w, { name: w.name, what: w.what }));
			focusOn(TEXT_INPUT);
		};
		return (
			<div class="pf-act is-open" ref={box}>
				<label class="pf-pick">
					{check}
					<span class="b">{name}</span>
				</label>
				<EditFields name={name} source={note ?? (quote && `出典「${quote}」`)} isBlank={field.isBlank} onClose={close} onRestore={note !== null || field.isBlank ? restore : null}>
					<TextField label="事業の名前" value={field.value} max={EDIT_MAX.workName} onInput={field.onInput} />
					<TextField label="事業の内容" value={w.edited?.what ?? w.what} max={EDIT_MAX.workWhat} multi onInput={(what) => onChange(editWork(w, { what }))} />
				</EditFields>
			</div>
		);
	}
	return (
		<div class="pf-act" ref={box}>
			<label class="pf-pick">
				{check}
				<span class="st">
					<span class="b">{name}</span>
					{workWhat(w) !== "" && <span>{workWhat(w)}</span>}
					{note && <span class="sub pf-from">{note}</span>}
				</span>
			</label>
			<span class="sub pf-stage">{w.stage}</span>
			<EditButton name={name} onClick={() => setOpen(true)} />
		</div>
	);
}

/** 実績。AI に渡すのはチェックしたもの (org.track) だけなので、読み取りの誤りは直すか、チェックを外せば使われない */
function Track({ org, items }: { org: Org; items: ReadHpResponse["track"] }) {
	const toggle = (text: string, on: boolean) => patchProfile({ track: items.map((t) => t.text).filter((t) => (t === text ? on : org.track.includes(t))) });
	return (
		<section>
			<h2>応募書類に記載できる実績</h2>
			<p class="sub pf-note">応募書類に使わない実績は、チェックを外してください。</p>
			<div class="pf-list">
				{items.map((t) => (
					<TrackRow key={t.text} org={org} item={t} onToggle={(on) => toggle(t.text, on)} />
				))}
			</div>
		</section>
	);
}

/** 実績 1 件。どの実績かは、直した後も読み取った文 (item.text) で見分ける */
function TrackRow({ org, item, onToggle }: { org: Org; item: ReadHpResponse["track"][number]; onToggle: (on: boolean) => void }) {
	const { open, setOpen, box, focusOn } = useEditor(TEXT_INPUT, OPENER);
	const save = (text: string) => patchProfile({ trackEdits: editTrack(org.trackEdits, item.text, text) });
	const field = useRequired(org.trackEdits?.find((e) => e.read === item.text)?.text ?? item.text, save);
	const text = trackText(org, item.text);
	const note = editedNote({ text: text !== item.text.trim() && item.text });
	const source = note ?? `出典「${item.quote}」`;
	const check = <input type="checkbox" checked={org.track.includes(item.text)} onChange={(e) => onToggle(e.currentTarget.checked)} />;
	if (open) {
		const close = () => {
			field.clear();
			setOpen(false);
		};
		const restore = () => {
			field.clear();
			save(item.text);
			focusOn(TEXT_INPUT);
		};
		return (
			<div class="pf-act is-open" ref={box}>
				<label class="pf-pick">
					{check}
					<span class="b">{text}</span>
				</label>
				<EditFields name={text} source={source} isBlank={field.isBlank} onClose={close} onRestore={note !== null || field.isBlank ? restore : null}>
					<TextField label="実績" value={field.value} max={EDIT_MAX.track} multi onInput={field.onInput} />
				</EditFields>
			</div>
		);
	}
	return (
		<div class="pf-act pf-track" ref={box}>
			<label class="pf-pick">
				{check}
				<span class="st">
					<span class="b">{text}</span>
					<span class="pf-quote">{source}</span>
				</span>
			</label>
			<EditButton name={text} onClick={() => setOpen(true)} />
		</div>
	);
}

/** 手で入力する団体の、右の欄 */
function BlankAnswers({ org, needed }: { org: Org; needed: Needed }) {
	return (
		<>
			<p class="pf-ask">入力すると、応募できる制度を絞り込めます。</p>
			{FIELD_ORDER.map((k) => (
				<AnswerField key={k} k={k} answers={org.answers} needed={needed[k]} onChange={updateAnswers} />
			))}
		</>
	);
}

/** 見本かホームページから読み取った団体の、右の欄。読み取った項目は値と出典を並べ、読み取れなかった項目は入力欄にする */
function ReadAnswers({ org, fields, needed }: { org: Org; fields: ReadHpResponse["fields"]; needed: Needed }) {
	const found = ANSWER_KEYS.filter((k) => hpAnswer(fields, k) !== null);
	const absent = FIELD_ORDER.filter((k) => hpAnswer(fields, k) === null);
	return (
		<>
			{found.length > 0 && <h3 class="pf-h3">ホームページから読み取った項目</h3>}
			{found.map((k) => (
				<ReadAnswer key={k} k={k} org={org} fields={fields} needed={needed[k]} />
			))}
			<h3 class="pf-h3 is-absent">ホームページに記載がない項目</h3>
			<p class="pf-ask">入力すると、応募できる制度を絞り込めます。</p>
			{absent.map((k) => (
				<AnswerField key={k} k={k} answers={org.answers} needed={needed[k]} onChange={updateAnswers} />
			))}
		</>
	);
}

const FIRST_INPUT = "select,input,.af-opts button";

/** 読み取った項目 1 つ。「修正」でその場に入力欄を開く */
function ReadAnswer({ k, org, fields, needed }: { k: AnswerKey; org: Org; fields: ReadHpResponse["fields"]; needed: number }) {
	const { open, setOpen, box, focusOn } = useEditor(FIRST_INPUT, OPENER);
	const origin = originOf(k, org, fields);
	if (origin === null) return null;
	const label = fieldLabel(k);
	// どちらも押したボタンが消えるので、続きの操作の場所へ移す
	const restore = () => {
		updateAnswers({ [k]: hpAnswer(fields, k)?.value ?? null } satisfies Partial<Answers>);
		focusOn(FIRST_INPUT);
	};
	const confirm = () => {
		patchProfile({ confirmed: [...org.confirmed, k] });
		focusOn(OPENER);
	};
	const cleared = answerText(k, org.answers[k]) === null;
	const source =
		origin.state === "read" ? `出典「${origin.quote}」` : cleared ? `ホームページから読み取った値（${origin.read}）を消しました。` : `修正済み（ホームページから読み取った値：${origin.read}）`;
	if (open) {
		return (
			<div ref={box}>
				<AnswerField k={k} answers={org.answers} needed={needed} onChange={updateAnswers}>
					<div class="sub">{source}</div>
					<div class="pf-acts">
						<button type="button" class="pf-link" aria-label={`${label}の修正を閉じる`} onClick={() => setOpen(false)}>
							閉じる
						</button>
						{origin.state === "edited" && (
							<button type="button" class="pf-link" aria-label={`${label}を元に戻す`} onClick={restore}>
								元に戻す
							</button>
						)}
					</div>
				</AnswerField>
			</div>
		);
	}
	const help = k === "members" ? FIELD_HELP[k] : undefined;
	return (
		<div class="pf-got" ref={box}>
			<div class="pf-got-v">
				<span class="sub">{label}</span>
				<span class="pf-v">{answerText(k, org.answers[k]) ?? "未入力"}</span>
				<span class="sub">{source}</span>
				{help && <span class="sub">{help}</span>}
				{origin.state === "read" && origin.unsure && (
					<>
						<span class="pf-unsure">
							<span class="mark">ホームページの記載から推測しました。合っていれば「確認済みにする」を、違っていれば「修正」を押してください。</span>
						</span>
						<button type="button" class="pf-link" aria-label={`${label}を確認済みにする`} onClick={confirm}>
							確認済みにする
						</button>
					</>
				)}
			</div>
			<button type="button" class="pf-link pf-edit" aria-label={`${label}を修正`} onClick={() => setOpen(true)}>
				修正
			</button>
		</div>
	);
}
