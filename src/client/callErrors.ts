// AI を使う API の失敗 (ApiCallError) を、利用者向けの文にする純粋関数。docs/api.md のエラーの表の「画面での扱いの例」に沿う。
// 使い方: rank の画面は rankErrorText(e)、下書きの画面は draftErrorText(e)、read-hp の画面は hpErrorText(e)。errorText は 3 つに共通の文
import type { ApiCallError } from "./api.ts";

export interface ErrorText {
	/** 何が起きたか */
	what: string;
	/** 次にできること */
	next: string;
}
type Failure = Pick<ApiCallError, "code" | "detail">;

const RETRY_LATER = "時間をおいて、もう一度お試しください。";

/** rank の失敗。1 日の回数の上限は、何の回数かと、今日もできることを書く */
export const rankErrorText = (e: Failure): ErrorText =>
	e.code === "rate_limited" ? { what: "おすすめの制度を選べる回数が、今日の上限に達しました。", next: "明日になると、また選べます。制度の一覧は今日も見られます。" } : errorText(e);

/** draft の失敗。下書きが残っている画面では、後ろに DRAFT_KEPT を続ける */
export const draftErrorText = (e: Failure): ErrorText =>
	e.code === "rate_limited" ? { what: "下書きの作成と修正ができる回数が、今日の上限に達しました。", next: "明日になると、また使えます。" } : errorText(e);
export const DRAFT_KEPT = "今の下書きは変わっていません。";

export function errorText(e: Failure): ErrorText {
	switch (e.code) {
		case "rate_limited":
			return { what: "今日使える回数の上限に達しました。", next: "明日になると、また使えます。" };
		case "daily_limit":
			return { what: "このサイト全体で、今日AIを使える量の上限に達しました。", next: "明日になると、また使えます。" };
		case "busy":
			return { what: "AIが混み合っています。", next: "少し待ってから、もう一度お試しください。" };
		case "model_failed":
			return { what: "AIの処理が途中で止まりました。", next: "もう一度お試しください。" };
		case "refused":
			return { what: "この内容は、AIが処理できませんでした。", next: "入力の内容を変えて、もう一度お試しください。" };
		case "network":
			return { what: "通信が途中で切れました。", next: "インターネットの接続を確かめて、もう一度お試しください。" };
		case "payload_too_large":
			return { what: "入力した内容が長すぎます。", next: "内容を短くして、もう一度お試しください。" };
		case "bad_request":
			return { what: "入力した内容を受け付けられませんでした。", next: "入力の内容を確かめて、もう一度お試しください。" };
		case "program_not_found":
			return { what: "この制度は見つかりませんでした。", next: "制度を選び直してください。" };
		case "bad_response":
		case "unsupported_media_type":
		case "forbidden_origin":
		case "method_not_allowed":
		case "not_found":
			return { what: "サイトとの通信がうまくいきませんでした。", next: "ページを再読み込みして、もう一度お試しください。" };
		default:
			return { what: "サイトの側で問題が起きました。", next: RETRY_LATER };
	}
}

const MANUAL = "下の「ホームページがない場合は、事業の内容を入力」からも制度を探せます。";

/** URL を入力していないとき (API を呼ぶ前に分かる) */
export const EMPTY_URL: ErrorText = { what: "URLが入力されていません。", next: "団体・会社のホームページのURLを入力してください。" };

/** read-hp の失敗。次にできること (URL を直す・手で入力) まで入れる。見本で試すリンクは同じ画面にいつも出ている */
export function hpErrorText(e: Failure): ErrorText {
	switch (e.code) {
		case "invalid_url":
			if (e.detail === "invalid" || e.detail === "scheme") return { what: "URLの書き方が正しくありません。", next: "ホームページを開いたときに画面の上に表示されるURLを、そのまま貼り付けてください。" };
			return { what: "このURLのページは読み取れません。", next: "インターネットで公開されているホームページのURLを入力してください。" };
		case "fetch_failed":
			return { what: "ホームページを開けませんでした。", next: `URLに間違いがないか確かめてください。${MANUAL}` };
		case "robots_disallowed":
			return { what: "このホームページは読み取れませんでした。", next: `自動での読み取りを受け付けない設定になっています。${MANUAL}` };
		case "no_text":
			return { what: "ホームページから文字を読み取れませんでした。画像だけのページなどは読み取れません。", next: MANUAL };
		case "refused":
			return { what: "このホームページの内容は、AIが処理できませんでした。", next: MANUAL };
		case "rate_limited":
			return { what: "今日ホームページを読み取れる回数の上限に達しました。", next: `明日になると、また読み取れます。${MANUAL}` };
		case "daily_limit": {
			// 手で入力しても AI は使えないが、条件に合う制度は探せる。見本は AI を呼ばない
			const t = errorText(e);
			return { what: t.what, next: `${t.next}団体の情報を入力すると、条件に合う制度の一覧は今日も見られます。見本の団体も、今日試せます。` };
		}
		case "bad_request":
			return { what: "このURLは読み取れませんでした。", next: "URLを確かめて、もう一度お試しください。" };
		default:
			return errorText(e);
	}
}

/** 入力した URL を直せば進む失敗か (入力欄に印を付け、カーソルを戻す) */
export const isUrlProblem = (e: Failure): boolean => ["invalid_url", "fetch_failed", "bad_request"].includes(e.code);
