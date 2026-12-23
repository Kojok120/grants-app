// 入口 (/)。URL の入力と、ホームページを読んでいるあいだの表示。
// 読み取りが成功したら団体の情報に入れて /profile へ (src/client/jobs.ts)。ほかの画面へ移っても読み取りは続く。
// 読み取った内容で手で直した団体の情報が消えるときは、入れずに、この画面の中で置き換えてよいかを聞く。
// 中止・失敗では、前の団体の情報も入力した URL も消さない
import { useEffect, useRef, useState } from "preact/hooks";
import type { ProgressWith } from "../api.ts";
import type { ReadHpPreview, ReadHpResponse } from "../../shared/api.ts";
import { useJob } from "../call.ts";
import { EMPTY_URL, hpErrorText, isUrlProblem, type ErrorText } from "../callErrors.ts";
import { HpAsk } from "../components/HpAsk.tsx";
import { useKintaro } from "../components/useKintaro.ts";
import { WaitPanel } from "../components/Wait.tsx";
import { hostOf, hpWaitView, toHpUrl } from "../hpWait.ts";
import { hpAsks, hpJob, keepOwn, startHp } from "../jobs.ts";
import { loadSample } from "../loadSample.ts";
import { enterSample, leaveSample } from "../org.ts";
import { navigate } from "../router.ts";
import { createSampleStart } from "../sampleStart.ts";
import { ExampleSheet } from "./MainExample.tsx";
import { HpLive, HpRead } from "./MainLive.tsx";
import "./Main.css";

const SAMPLE_FAILED: ErrorText = { what: "見本を読み込めませんでした。", next: "ページを再読み込みして、もう一度お試しください。" };

export function Main() {
	const hp = useJob(hpJob);
	// ほかの画面から戻ったときは、読み取っている (失敗した) URL を出す
	const [url, setUrl] = useState(() => (hp.state.status === "idle" ? "" : (hp.req?.url ?? "")));
	const [empty, setEmpty] = useState(false);
	const [sampleFailed, setSampleFailed] = useState(false);
	const [sample] = useState(() => createSampleStart(loadSample));
	useEffect(() => sample.cancel, [sample]);
	const { state } = hp;
	if (state.status === "running") return <Reading url={url} startedAt={state.startedAt} progress={state.progress} onCancel={hp.cancel} />;
	const held = hpJob.held();
	if (held !== null && hpAsks()) return <Replace url={hp.req?.url ?? ""} res={held} />;

	const failed = state.status === "failed" ? state.error : null;
	const error = sampleFailed ? SAMPLE_FAILED : empty ? EMPTY_URL : failed && hpErrorText(failed);
	const submit = (e: Event) => {
		e.preventDefault();
		const target = toHpUrl(url);
		sample.cancel();
		setSampleFailed(false);
		setEmpty(target === null);
		if (target === null) return;
		startHp(target);
		scrollTo(0, 0);
	};
	const trySample = () => {
		sample.start(
			(s) => {
				enterSample(s);
				navigate("/plan");
			},
			() => setSampleFailed(true),
		);
	};
	return (
		<Entry
			url={url}
			onUrl={setUrl}
			onSubmit={submit}
			onSample={trySample}
			error={error}
			wrongUrl={!sampleFailed && (empty || (failed !== null && isUrlProblem(failed)))}
			cancelled={state.status === "idle" && state.cancelled}
		/>
	);
}

interface EntryProps {
	url: string;
	onUrl: (v: string) => void;
	onSubmit: (e: Event) => void;
	onSample: () => void;
	error: ErrorText | null;
	/** URL を直せば進む失敗 */
	wrongUrl: boolean;
	/** 読み取りを中止して戻ってきた */
	cancelled: boolean;
}

function Entry({ url, onUrl, onSubmit, onSample, error, wrongUrl, cancelled }: EntryProps) {
	const input = useRef<HTMLInputElement>(null);
	// 失敗・中止で戻ったら、入力欄から続けられるようにする
	const back = cancelled || error !== null;
	useEffect(() => {
		if (back) input.current?.focus();
	}, [back, error?.what]);
	return (
		<main class="mn-hero">
			<div class="mn-lead">
				<div class="mn-in">
					<h1 class="mn-h1">
						ホームページから、
						<br />
						応募できる助成金を探す
					</h1>
					<p class="mn-sub">URLを入力すると、AIがホームページを読み取り、応募できそうな助成金を選びます。応募書類の下書きも作れます。</p>
					<form class="mn-form" noValidate onSubmit={onSubmit}>
						<label for="url" class="b">
							団体・会社のホームページのURL
						</label>
						<div class="mn-url">
							<input
								ref={input}
								id="url"
								type="url"
								placeholder="https://"
								autocomplete="url"
								value={url}
								onInput={(e) => onUrl(e.currentTarget.value)}
								aria-invalid={wrongUrl}
								aria-describedby={error ? "url-error" : undefined}
							/>
							<button type="submit" class="btn">
								制度を探す
							</button>
						</div>
						{error && (
							<p id="url-error" class="mn-error" role="alert">
								<strong>{error.what}</strong>
								<br />
								{error.next}
							</p>
						)}
						{cancelled && !error && (
							<p class="mn-stopped" role="status">
								読み取りを中止しました。
							</p>
						)}
						<div class="mn-links">
							{/* 見本を試した後でも、自分の団体の情報を入力する */}
							<a href="/profile" onClick={leaveSample}>
								ホームページがない場合は、事業の内容を入力
							</a>
							<button type="button" onClick={onSample}>
								見本の団体（架空）で試す
							</button>
						</div>
					</form>
				</div>
			</div>
			<ExampleSheet />
		</main>
	);
}

interface ReadingProps {
	url: string;
	startedAt: number;
	progress: ProgressWith<ReadHpPreview> | null;
	onCancel: () => void;
}

function Reading({ url, startedAt, progress, onCancel }: ReadingProps) {
	const kt = useKintaro("reading");
	const head = useRef<HTMLHeadingElement>(null);
	useEffect(() => head.current?.focus({ preventScroll: true }), []);
	return (
		<main class="mn-hero is-reading" data-kt-stage>
			<div class="mn-lead">
				<div class="mn-in">
					<h1 class="mn-h1 is-wait" tabIndex={-1} ref={head}>
						ホームページを読んでいます
					</h1>
					<WaitPanel
						dark
						view={hpWaitView(progress)}
						startedAt={startedAt}
						takes="読み取りに30秒〜1分半ほどかかります"
						closing="ほかの画面を見ていても、読み取りは続きます。このタブを閉じるか、ページを再読み込みすると、読み取りは中止されます。"
						onCancel={onCancel}
					>
						<div class="mn-host">{hostOf(url.trim())}</div>
					</WaitPanel>
				</div>
			</div>
			<HpLive progress={progress} away={kt.away} />
			<div class="kt-layer" ref={kt.layer} aria-hidden="true" />
		</main>
	);
}

/** 読み取りが終わり、手で直した団体の情報を置き換えてよいかを聞く。選ぶまで、入口に戻るたびに出す */
function Replace({ url, res }: { url: string; res: ReadHpResponse }) {
	const head = useRef<HTMLHeadingElement>(null);
	// 読み取りの途中で下まで読んでいても、聞いていることが見えるように上へ戻す
	useEffect(() => {
		head.current?.focus({ preventScroll: true });
		scrollTo(0, 0);
	}, []);
	return (
		<main class="mn-hero is-reading">
			<div class="mn-lead">
				<div class="mn-in">
					<h1 class="mn-h1 is-wait" tabIndex={-1} ref={head}>
						ホームページを読み取りました
					</h1>
					<div class="wait is-dark">
						<div class="mn-host">{hostOf(url.trim())}</div>
						<HpAsk dark onKeep={keepOwn} />
					</div>
				</div>
			</div>
			<HpRead res={res} />
		</main>
	);
}
