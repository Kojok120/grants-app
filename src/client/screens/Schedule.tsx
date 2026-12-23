// スケジュール (/schedule)
// おすすめの制度 (rank の picks) の日程と注意点を、月の帯と、日程と注意点の表で出す。締切の過ぎた制度は載せない
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AheadNote } from "../../shared/ahead.ts";
import { jstToday } from "../../shared/catalog.ts";
import { scheduleEvents, toIcs } from "../../shared/ics.ts";
import { buildSchedule, placeLabels, stripOf, type ScheduleRow, type Strip } from "../../shared/schedule.ts";
import { useAhead } from "../ahead.ts";
import { findProgram } from "../data.ts";
import { useRank } from "../results.ts";
import { saveFile } from "../saveFile.ts";
import { useProfile } from "../store.ts";
import "./Schedule.css";

const CAL_NAME = "助成金のスケジュール";
const pct = (x: number): string => `${(x * 100).toFixed(2)}%`;
const nameOf = (id: string): string => findProgram(id)?.name ?? id;
/** 日付の添え書きの説明。添え書きの付け方は src/shared/schedule.ts の BASIS_SUB */
const LEGEND: readonly (readonly [string, string])[] = [
	["何も付いていない日付", "公式ページや今回の募集要項に書かれている日付です。"],
	["予定・例年", "公式ページなどに、予定や例年の時期として書かれている日付です。"],
	["目安", "前回の募集の日付をもとにしたもので、今回とは違うことがあります。"],
];

export function Schedule() {
	const profile = useProfile();
	const rank = useRank(profile);
	const ahead = useAhead();
	return (
		<main class="desk">
			<article class="paper wide">
				<Body rank={rank} ahead={ahead} legalForm={profile.answers.legal_form ?? null} />
			</article>
		</main>
	);
}

function Body({ rank, ahead, legalForm }: { rank: ReturnType<typeof useRank>; ahead: ReturnType<typeof useAhead>; legalForm: string | null }) {
	if (rank.status === "loading") return <Head />;
	if (rank.status === "none") {
		return (
			<section>
				<Head />
				<p class="sch-lead">
					<a href="/plan">おすすめの制度</a>を見ると、その制度の日程と注意点がここに表示されます。
				</p>
			</section>
		);
	}
	if (ahead.status === "loading") return <Head />;
	if (rank.status === "error" || ahead.status === "error") {
		return (
			<section>
				<Head />
				<p class="sch-lead">日程を読み込めませんでした。ページを再読み込みしてください。</p>
			</section>
		);
	}
	const today = jstToday(new Date()).iso;
	const s = buildSchedule(
		rank.rank.picks.map((p) => p.id),
		findProgram,
		(id) => ahead.file.programs[id],
		today,
		legalForm,
	);
	const stale = rank.stale && (
		<p class="sch-lead sch-stale">
			この日程は、団体の情報を変える前におすすめした制度のものです。<a href="/plan">おすすめの制度を見直す</a>
		</p>
	);
	if (s.programs.length === 0) {
		return (
			<section>
				<Head />
				{stale}
				<p class="sch-lead">
					{/* 受付が終わったのか、おすすめが無い (0 件・制度のデータの更新で無くなった) のかを分けて伝える */}
					{rank.rank.picks.some((p) => findProgram(p.id)) ? "おすすめの制度は、どれも今回の受付が終了しています。" : "日程を表示できるおすすめの制度がありません。"}
					<a href="/plan">おすすめの制度を選び直してください</a>。
				</p>
			</section>
		);
	}
	const events = scheduleEvents(s.rows, findProgram);
	const strip = stripOf(
		s.rows,
		s.programs.map((p) => p.id),
		today,
	);
	return (
		<>
			<section>
				<Head onCalendar={events.length > 0 ? () => saveFile(`${CAL_NAME}.ics`, toIcs(events, new Date(), CAL_NAME), "text/calendar;charset=utf-8") : undefined} />
				{stale}
				{strip.lanes.length > 0 && <Gantt strip={strip} rows={s.rows} />}
			</section>
			<section>
				<h2 class="sch-h2">日程と注意点</h2>
				<dl class="sch-legend">
					{LEGEND.map(([name, text]) => (
						<div key={name}>
							<dt>{name}</dt>
							<dd>{text}</dd>
						</div>
					))}
				</dl>
				<p class="sub sch-check">「予定」「例年」「目安」の日付は、公式ページで今回の日付を確認してください。</p>
				<table class="t">
					<thead>
						<tr>
							<th scope="col" style={{ width: "15%" }}>
								日付
							</th>
							<th scope="col" style={{ width: "29%" }}>
								内容
							</th>
							<th scope="col" style={{ width: "56%" }}>
								注意点
							</th>
						</tr>
					</thead>
					<tbody>
						{s.rows.map((r) => (
							<Row key={r.key} r={r} />
						))}
					</tbody>
				</table>
			</section>
		</>
	);
}

function Head({ onCalendar }: { onCalendar?: (() => void) | undefined }) {
	return (
		<div class="sch-head">
			<h1>スケジュール</h1>
			{onCalendar && (
				<button type="button" class="btn" onClick={onCalendar}>
					カレンダーに追加
				</button>
			)}
		</div>
	);
}

function Row({ r }: { r: ScheduleRow }) {
	return (
		<tr>
			<th scope="row">
				<span class={r.plain ? "sch-dp" : "mh sch-d"}>
					{r.dateText}
					{r.weekday !== null && ` ${r.weekday}`}
				</span>
				{r.subs.length > 0 && (
					<>
						<br />
						<span class="sub sch-sub">{r.subs.join("・")}</span>
					</>
				)}
			</th>
			<td data-l="内容">
				<span class="b">{r.label}</span>
				<br />
				<span class="sub sch-sub">{nameOf(r.programId)}</span>
			</td>
			<td data-l={r.notes.length > 0 ? "注意点" : undefined}>
				{r.notes.length > 0 && (
					<div class="st sch-notes">
						{r.notes.map((n, i) => (
							<Note key={i} n={n} row={r} />
						))}
					</div>
				)}
			</td>
		</tr>
	);
}

/** 行は今回の日程で、注意は前回の回のものなら、そう添える */
function Note({ n, row }: { n: AheadNote; row: ScheduleRow }) {
	return (
		<span>
			{n.note}
			{n.basis === "前回の例" && row.basis !== "前回の例" && <span class="sub">（前回の募集要項より）</span>}
		</span>
	);
}

/** 帯の幅 (px)。点の下の字が重ならないように置くために測る */
function useWidth() {
	const ref = useRef<HTMLDivElement>(null);
	const [w, set] = useState(760);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		set(el.clientWidth);
		const o = new ResizeObserver(() => set(el.clientWidth));
		o.observe(el);
		return () => o.disconnect();
	}, []);
	return { ref, width: w };
}

/** 月の帯: 今日の印と、制度ごとの行に締切・結果・入金などの点。締切は塗った丸、入金は四角、ほかの日は輪 */
function Gantt({ strip, rows }: { strip: Strip; rows: readonly ScheduleRow[] }) {
	const { ref, width } = useWidth();
	const byKey = new Map(rows.map((r) => [r.key, r]));
	// 「今日」の字 (今日の線の 8px 左から 18px 右まで) と重なる月の字 (幅 33px まで) は出さない
	const months = strip.months.filter((m) => {
		const d = (m.x - strip.today) * width;
		return d >= 22 || d <= -45;
	});
	const grid = (
		<>
			{strip.months.map((m) => (
				<div key={m.text + m.x} class="sch-grid" style={{ left: pct(m.x) }} />
			))}
			<div class="sch-now" style={{ left: pct(strip.today) }} />
		</>
	);
	return (
		<div class="sch-gantt" aria-hidden="true">
			<div class="sch-axis" ref={ref}>
				<span class="sch-today" style={{ left: pct(strip.today) }}>
					今日
				</span>
				{months.map((m) => (
					<span key={m.text + m.x} style={{ left: pct(m.x) }}>
						{m.text}
					</span>
				))}
			</div>
			{strip.lanes.map((lane) => {
				const anchors = placeLabels(lane.points, width);
				return (
					<div key={lane.programId} class="sch-lane">
						<div class="sch-name">{nameOf(lane.programId)}</div>
						<div class="sch-track">
							{grid}
							{lane.bar && <div class="sch-bar" style={{ left: pct(lane.bar.from), width: pct(lane.bar.to - lane.bar.from) }} />}
							{lane.points.map((pt, i) => {
								const r = byKey.get(pt.key);
								const kind = pt.type === "締切" ? " is-due" : pt.type === "入金" ? " is-pay" : "";
								const anchor = anchors[i] ?? null;
								return (
									<div key={pt.key}>
										<div class={`sch-dot${kind}`} style={{ left: pct(pt.x) }} title={r ? `${r.dateText} ${r.label}` : pt.text} />
										{anchor !== null && (
											<span class={`sch-pt${kind}`} style={{ left: pct(pt.x), transform: anchor === "center" ? "translateX(-50%)" : anchor === "start" ? "translateX(-6px)" : "translateX(calc(-100% + 6px))" }}>
												{pt.text}
											</span>
										)}
									</div>
								);
							})}
						</div>
					</div>
				);
			})}
		</div>
	);
}
