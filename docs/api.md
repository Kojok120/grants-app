# AI を使う API の取り決め

画面 (src/client) から呼ぶ 3 つの API の入力・出力・エラー。型は `src/shared/api.ts` にあり、画面はそれを import して使う (入力の zod スキーマもある)。

| API | すること | モデル (系統) | 1 つの IP の 1 日の回数 |
|---|---|---|---|
| `POST /api/read-hp` | 団体のホームページから団体の情報を読み取る | sonnet | 5 |
| `POST /api/rank` | 応募を勧める制度を選び、理由と類似の採択事例を付ける。見送りをおすすめする制度と、事業の近い採択先も返す | sonnet | 10 |
| `POST /api/draft` | 応募書類の下書きを作る・対話で修正する | opus | 20 |

## 共通

- `POST`、`Content-Type: application/json`。本文は 256KB まで。ほかのサイトのページから呼ぶと 403 (`Origin` がこのサイトと違うとき)
- 応答は JSON。成功は 200、失敗は `{ "error": コード, "detail"?: 文字 }`。要求に `Accept: application/x-ndjson` があれば、進み具合を流す (「進み具合 (NDJSON)」の節)
- サーバーは入力を保存しない (記録に残すのは回数・額・使ったモデルだけ)。団体の情報と下書きは画面の localStorage に置く
- 成功の応答には `model` (答えたモデルの版、例 `claude-sonnet-5-6`) と `fallback` (最初のモデルが断り、別のモデルが答えたら true) が付く
- モデルの答えはサーバーで照合してから返す。ページや入力に無い引用・数字・採択先は、捨てるか印を付ける (各 API の節を参照)
- 時間がかかる。目安は read-hp が 30〜90 秒、rank が 20〜60 秒、draft の作成が 1〜3 分、修正が 20〜60 秒 (実測の例は rank 18.5 秒、read-hp 33 秒、draft の作成 52 秒)。待つあいだは、進み具合 (NDJSON) でサーバーで実際に進んだことを出す

### エラー

| コード | HTTP | 意味 | 画面での扱いの例 |
|---|---|---|---|
| `bad_request` | 400 | 入力の形が違う (`detail` に項目と理由) | 入力を見直してもらう |
| `invalid_url` | 400 | URL が使えない (`detail`: `invalid`・`scheme`・`credentials`・`port`・`ip`・`local`・`too_long`) | 公開のホームページの URL を入れてもらう |
| `payload_too_large` | 413 | 本文が大きすぎる | 資料を短くしてもらう |
| `unsupported_media_type` | 415 | JSON ではない | (画面の誤り) |
| `forbidden_origin` | 403 | ほかのサイトからの呼び出し | (画面の誤り) |
| `method_not_allowed` / `not_found` | 405 / 404 | POST でない / 無い API | (画面の誤り) |
| `program_not_found` | 404 | draft の `programId` の制度が無い | 制度を選び直してもらう |
| `rate_limited` | 429 | この IP の今日の回数を使い切った | 明日また使えると伝える。手入力は使える |
| `daily_limit` | 429 | サイト全体の今日の額の上限に達した | 明日また使えると伝える。手入力は使える |
| `fetch_failed` | 422 | ホームページを取得できない (HTML でない・ドメインが無い・応答がない・robots.txt がサーバーの不調で取れない・別のホストへの転送など) | URL を確かめるか、手入力に切り替えてもらう |
| `robots_disallowed` | 422 | robots.txt で読み取りが断られている | 手入力に切り替えてもらう |
| `no_text` | 422 | ページに本文の文字が無い (画像だけ・JavaScript で描くページ) | 手入力に切り替えてもらう |
| `refused` | 422 | モデルが安全のため答えを断った | 入力を変えて試すか、手入力 |
| `model_failed` | 502 | モデルの答えが壊れていた・途中で切れた | もう一度試してもらう |
| `busy` | 503 | モデルが混んでいる | 少し待ってもう一度 |
| `not_configured` / `data_unavailable` / `internal_error` | 500 | サーバーの設定・データの不備 | 時間をおいて試してもらう |

日付の区切りは日本時間の 0 時。回数は呼び出しを受け付けた時点で数える (形の誤り・URL の誤り・上限の超過は数えない)。

## 進み具合 (NDJSON)

3 つの API とも、要求に `Accept: application/x-ndjson` を付けると、応答を NDJSON (1 行 1 JSON、行末は `\n`) で流す。付けなければ今までどおり JSON を 1 つ返す。画面からは `src/client/api.ts` の `readHp`・`rank`・`draft` で呼ぶ (行に分ける・失敗を同じ形にする・中止を受ける)。型は `src/shared/api.ts` の `Progress`・`StreamEvent`。

- 流し始める前に分かる失敗 (`bad_request`・`invalid_url`・`payload_too_large`・`unsupported_media_type`・`forbidden_origin`・`program_not_found`・`data_unavailable`・`not_configured`・`rate_limited`・`daily_limit`) は、今までどおり HTTP の状態つきの JSON で返す
- 流し始めたら HTTP は 200。ヘッダは `Content-Type: application/x-ndjson; charset=utf-8`・`Cache-Control: no-store`
- 行の順: `{"type":"progress", ...}` を何度か → 最後に次のどちらかを 1 つ
  - `{"type":"result","body": …}`: `body` は JSON で返すときの応答と同じ
  - `{"type":"error","error": コード, "detail"?: 文字}`: コードは上のエラーの表と同じ (流し始めた後に起きるのは `fetch_failed`・`robots_disallowed`・`no_text`・`invalid_url` (転送先)・`refused`・`model_failed`・`busy`・`not_configured`・`internal_error`)
- 10 秒ほど何も送らないと、同じ `progress` の行を送り直す (黙っている接続を経路で切られないように)。同じ行が続いても進んだわけではない
- 利用者が接続を切ると (画面の中止・ページを閉じる)、サーバーはモデルの呼び出しを止め、回数と額を精算する。途中で止めた呼び出しの額は分からないので、確保した見込みの額のまま数える
- 知らない `stage` の行は読み飛ばす (段階を足しても古い画面が止まらないように)

### 段階 (stage)

`done`・`total` は数えられる段階だけに付く。数はサーバーで実際に終わったもの (経過時間からの推測ではない)。

| API | 順 | stage | done / total | 意味 |
|---|---|---|---|---|
| read-hp | 1 | `fetch` | 取りに行き終えたページ / 取りに行くページ | 最初は `done: 0, total: null`。最初のページを読んで、同じホストのリンクから読むページを選ぶと `total` が決まる (最大 12)。`done` は読めなかったページも数える (読めたページは結果の `pages`) |
| read-hp | 2 | `thinking` | なし | モデルが考えている (中身は流さない) |
| read-hp | 3 | `writing` | 書き終えた項目 / 13 | 項目 9 つ (`fields`) と、要約・使いたい費用・事業・実績の 4 つ |
| read-hp | 4 | `verify` | なし | 引用がページにあるかを照合している |
| rank | 1 | `candidates` | 候補にした制度の数 / 制度の総数 | 条件に合う・未判定で、受付が終わっていない制度に絞った (例: 220 件のうち 151 件。費用の立て替えが難しいと答えた団体では、後払いの制度も除く)。内訳は中身の `filter`。候補が 0 件ならこの後すぐ `result` |
| rank | 2 | `thinking` | なし | |
| rank | 3 | `writing` | 書き終えた数 / 選ぶ数 + 2 | 勧める制度 (`picks`) を 1 件ずつ数え、その後の見送り (`skips`)・類似する団体 (`peers`) をそれぞれ 1 つと数える。選ぶ数は 8 と候補の数の小さいほう。モデルはそれより少なく選ぶこともある (そのときは `total` に届く前に `verify` になる) |
| rank | 4 | `verify` | なし | id・採択先・文 (です・ます調、日付の言葉、元の文の写し) を照合している |
| draft (作成) | 1 | `thinking` | なし | |
| draft (作成) | 2 | `writing` | 書き終えた節 / 7、`section` | `section` は今書いている節の key (`overview` … `outcome`)。題・サマリーを書いているあいだと、7 節の後の質問・注記を書いているあいだは `null` |
| draft (作成) | 3 | `verify` | なし | 数字・固有名・引用を照合している |
| draft (修正) | 1 | `thinking` | なし | |
| draft (修正) | 2 | `writing` | 書き終えた変更 / `null` | いくつ直すかは前もって分からないので `total` は `null` |
| draft (修正) | 3 | `verify` | なし | |

- モデルが断り、別のモデルが答え直すとき (`fallback`) は、`writing` から `thinking` に戻り、`done` は 0 から数え直す
- 書いている段階の数え方: モデルの途中の出力 (書きかけの JSON) を前から読み、配列の要素や項目が閉じた数を数える (`worker/lib/progress.ts`)。構造化出力はスキーマの項目の順に書かれるので、閉じた数がそのまま書き終えた数になる

例 (rank):

```
{"type":"progress","stage":"candidates","done":151,"total":220}
{"type":"progress","stage":"thinking"}
{"type":"progress","stage":"writing","done":0,"total":10}
{"type":"progress","stage":"writing","done":1,"total":10}
…
{"type":"progress","stage":"verify"}
{"type":"result","body":{"picks":[…],"skips":[…],"peers":[…],"candidates":151,"model":"claude-sonnet-5-6","fallback":false}}
```

### 途中の中身 (content)

read-hp・rank・draft の作成の `progress` の行には、`content` が付く。待つあいだの画面に、サーバーで読んだもの・モデルが書き終えたものを少しずつ出すため。型は `src/shared/api.ts` の `ReadHpPreview`・`RankPreview`・`DraftPreview`、作り方は `worker/lib/preview.ts`。draft の修正には付かない。

- **積み上げ**: どの行の `content` も、それまでの中身の全体 (差分ではない)。画面は行を受けるたびに中身を置き換える。10 秒ごとの送り直しの行も同じ中身を持つので、行を取りこぼしても次の行で戻る
- **暫定 (`provisional`)**: モデルが書き終えた分は `provisional` の下に入る。照合の前の暫定のもので、最後の `result` が正。画面では「確認前」と分かるように出し、`result` を受けたら `result` に置き換える。`provisional` の外 (read-hp の `pages`、rank の `filter`) はサーバーで確かめた確定のもの
- **答え直し (`fallback`)**: モデルが断り別のモデルが答え直すときは、`thinking` に戻る行で `provisional` が空に戻る (画面は前の中身を消す)
- **量の上限**: 結果と同じ (rank の `picks` 8 件・`skips` 6 件・`peers` 4 団体、read-hp の `activities`・`track` 6 件)。採択先のデータは結果より多くは出さない (類似の採択事例 `cases` は途中では出さない)
- 古い画面は `content` を読み飛ばす (知らない項目は無視する約束)。中身の中の知らない項目も無視してよい

流す前にかける照合 (最後の照合と同じ関数を、書き終えた要素にかける。最後の照合は前から順に要素を見て、前の要素だけで残すかを決めるので、途中で出たものは `result` にも残る):

| API | 流す中身 | 流す前にかける照合 | `result` に任せる照合 (途中では出さないか、そのまま出す) |
|---|---|---|---|
| read-hp | `fields` (書き終えた項目)・`activities`・`track` | 引用が取ってきた本文にあるか、値の形、値が引用と合うか (年月・人数・団体名・都道府県)、実績の数字が引用にあるか | 要約 `summary`・使いたい費用 `need`・注記 `notes` は流さない |
| rank | `picks` (id と理由だけ)・`skips`・`peers` | id が候補にあるか・重複、理由がです・ます調か、作った日を前提にした言葉、見送りが勧める制度と重ならないか、類似する団体はモデルに渡した団体か、理由と説明が採択先の元の文の写しでないか、言い切っていない理由 (その制度の理由だけを見る)、「確認が必要です」で終わる見送りの理由。言い方の直し (「この制度は」「先払い」) も同じ | 不足している情報 `lacking` (3 つ以上の制度に出た決まり文句を外す照合が全体を見る) と類似の採択事例 `cases` は流さない |
| draft (作成) | 題・サマリー・書き終えた節 | 節の段落の照合 (数字・固有名・引用の印 `flags`、`kind`・`blanks`)。同じ節が 2 度あれば最初のもの | 題・サマリーの印 `headFlags` (後に書かれる段落の固有名を使う)、質問 `questions`・注記 `notes` は流さない |

API ごとの中身:

- read-hp (`ReadHpPreview`)
  - `pages`: 読み終えたページ `{ url, title }` (確定)。`fetch` の段階で 1 ページ読むたびに増える (読めなかったページは入らない。順は読む予定の順)。ページを読み終えた後は結果の `pages` と同じ (同じ行ばかりのページは最後に外れることがある)
  - `provisional.fields`: 書き終えた項目だけ (形は結果の `fields` と同じ)。項目が無い = まだ書いていない、`null` = 書いたが読み取れなかった (照合で捨てた値も `null`)。同じ項目を 2 度書いたときは、最初の値が照合で捨てられれば 2 度目の値が入る (`null` から値に変わることがある)
  - `provisional.activities`・`provisional.track`: 結果と同じ形
- rank (`RankPreview`)
  - `filter` (確定。`candidates` の段階から付く): `programs` 制度の総数、`candidates` 候補の数、`undecided` 候補のうち未判定、`excluded` 対象外 `{ count, reasons: [{ key, count }] }`、`advance` 応募はできるが、後払いで費用の立て替えが難しい、`closed` どちらでもないが今回の受付が終了。`programs = candidates + excluded.count + advance + closed`
  - 数え方: 対象外、`advance`、`closed` の順に、先に当てはまったものに数える (対象外で受付も終わった制度は対象外)。対象外は 1 制度を 1 つの理由に数え、合わない条件が複数あれば、判定 (`src/shared/gate.ts` の `conditions`) の条件の並びで最初のもの。理由ごとの件数の合計は `excluded.count` と同じ。`reasons` は件数の多い順 (同じ数なら条件の並び)
  - 理由の `key` は条件の元になった terms の項目: `company` (会社は応募できない) / `npo`・`nonprofit`・`voluntary`・`individual` (NPO法人、社団法人・財団法人、任意団体、個人事業主は応募できない) / `prefs` (所在地) / `max_age_years` (設立から◯年以内) / `min_age_years` (設立から◯年以上) / `min_track_years` (活動実績の年数) / `min_employees` (従業員数) / `min_members` (活動人数) / `needs_equity` (投資家からの資金調達) / `pay` (後払いで費用の立て替えが必要)。画面の文は画面で決める。知らない key は「ほか」に入れる
  - `provisional.picks`: `{ id, reasons }` (勧める順)。`provisional.skips`・`provisional.peers`: 結果と同じ形
- draft の作成 (`DraftPreview`)
  - `provisional.title`・`provisional.summary`: まだ書いていなければ `null`
  - `provisional.sections`: 書き終えた節 (結果の節と同じ形、決まった順)。節の key は節の最後に書かれるので、節が閉じてから入る (書いている途中の節は入らない。今書いている節は `writing` の行の `section`)

例 (rank の行の一部):

```
{"type":"progress","stage":"candidates","done":156,"total":220,"content":{"filter":{"programs":220,"candidates":156,"undecided":40,"excluded":{"count":41,"reasons":[{"key":"prefs","count":35},{"key":"min_employees","count":4},{"key":"company","count":2}]},"advance":7,"closed":16},"provisional":{"picks":[],"skips":[],"peers":[]}}}
{"type":"progress","stage":"writing","done":1,"total":10,"content":{"filter":{…},"provisional":{"picks":[{"id":"example-grant","reasons":["…"]}],"skips":[],"peers":[]}}}
```

### 画面の部品 (src/client/api.ts)

- `readHp(req, { onProgress, signal })` などは結果の本文 (`ReadHpResponse` など) を返す。`onProgress` は `progress` の行ごとに、`Progress` に型の付いた中身 `content` (`ReadHpPreview`・`RankPreview`・`DraftPreview`) を足したもの (`ProgressWith<C>`) を受ける。中身の無い行 (draft の修正) と、形を読めなかった行の `content` は `null` (中身は何も出さない)
- 失敗はすべて `ApiCallError` (`code`・`detail`・`status`)。HTTP の状態つきの失敗は `status` に状態、流れの中の `error` は `status: null`。`code` は上のエラーのコードのほかに `network` (通信が切れた・結果の前に流れが終わった)・`aborted` (`signal` で中止した)・`bad_response` (応答の形が違う)
- 利用者向けの文は `src/client/callErrors.ts` (`errorText` は 3 つの API に共通、`rankErrorText`・`draftErrorText`・`hpErrorText` は API ごと)。コードを足したら文も足す
- 画面からは `src/client/jobs.ts` の呼び出しを `src/client/call.ts` の `useJob` で使う (二重に押しても 1 回・中止・中止の後に届いた結果を捨てる。ほかの画面へ移っても続き、タブを閉じる・再読み込みすると切れる)

## POST /api/read-hp

入力:

```json
{ "url": "https://example-npo.jp/" }
```

- http/https の公開のホスト名だけ。IP アドレスの直書き・localhost・`.local` などの社内向けの名前・既定でないポート・`user:pass@` は `invalid_url`
- サーバーは最初のページと、同じホストのリンクのうち団体の説明に近いページ (概要・沿革・理念・事業・活動など) を合わせて最大 12 ページ読む。robots.txt を守り (User-Agent `grants-app-reader/1.0`)、本文は合わせて 40,000 字まで

出力 (`ReadHpResponse`):

```json
{
  "fields": {
    "orgName": { "value": "特定非営利活動法人よりみち食堂ネット", "quote": "名称 特定非営利活動法人よりみち食堂ネット", "url": "https://example-npo.jp/about/", "inferred": false },
    "legal_form": { "value": "特定非営利活動法人", "quote": "…", "url": "…", "inferred": false },
    "pref": { "value": "岡山県", "quote": "所在地 岡山県倉敷市中央1-2-3", "url": "…", "inferred": false },
    "city": { "value": "倉敷市", "quote": "…", "url": "…", "inferred": false },
    "founded": { "value": "2025-04", "quote": "設立 2025年4月", "url": "…", "inferred": false },
    "active_since": null,
    "employees": null,
    "members": { "value": 8, "quote": "会員数 8名", "url": "…", "inferred": false },
    "invested": null
  },
  "notes": [{ "key": "active_since", "text": "「2023年」とあるが月の記載がない" }],
  "summary": { "text": "倉敷市の公民館で、こども食堂と中学生の学習支援を開いている。", "sources": [{ "quote": "…", "url": "…" }] },
  "need": { "text": "食材を保存する冷蔵庫と、学習支援の教材", "sources": [{ "quote": "…", "url": "…" }] },
  "activities": [{ "name": "こども食堂", "what": "地域の子どもに月2回、食事を出す", "stage": "実施中", "target": true, "quote": "…", "url": "…" }],
  "track": [{ "text": "公民館と連携して開催", "quote": "…", "url": "…" }],
  "pages": [{ "url": "https://example-npo.jp/", "title": "トップ" }],
  "dropped": [{ "key": "employees", "reason": "quote_not_found" }],
  "model": "claude-sonnet-5-6",
  "fallback": false
}
```

- `fields` の各項目は、読み取れたら `{ value, quote, url, inferred }`、読み取れなければ `null`。`quote` はページの原文の引用 (サーバーで本文にあることを確かめた)、`url` はその文があるページ。`inferred: true` は「はっきり書いてはいないが、書いてあることから判断した」(例: 住所が市だけで都道府県を判断した)。画面では確認を促す
- 値の形: `founded`・`active_since` は `YYYY-MM` (月が分からなければ `null` にし、`notes` に理由)。`employees`・`members` は整数。`invested` は真偽。`pref` は `PREFECTURES` のどれか。`legal_form` は `LEGAL_FORMS` のどれか
- 数の照合: `employees`・`members` は引用に同じ数があるものだけ通す。ただし従業員 0 人は、「有給の職員はいません」「スタッフは全員ボランティア」のような雇用している人がいないと言う文からも読む (言い方の範囲は `worker/lib/hp.ts` の `saysNoEmployees`。過去の「いませんでした」・常勤だけの否定・理事だけが全員ボランティア、は通さない)
- 団体の情報 (`src/client/store.ts` の Profile) への入れ方: `orgName` ← `fields.orgName.value`、`hpUrl` ← 入力の URL、`answers.*` ← `fields` の同じ名前の値 (`city` は判定に使わないので表示だけ)、`activities` ← `summary.text`、`need` ← `need.text`、`works` ← `activities` (名前・内容・段階・`target`)、`track` ← `track` の `text` (利用者が直した文は `works[].edited` と `trackEdits` に別に置く)、`source` ← `"hp"`。`can_advance_money` (費用の立て替え) はホームページからは読まないので、利用者に聞く。この入れ方は `src/shared/profile.ts` の `profileFromHp` (画面と見本を作るスクリプトが使う)
- `notes`: 値を入れられなかった項目の注記 (例: 年だけあって月が無い)。画面の「ホームページに記載がない項目」の補足に使える
- `activities`・`track`: 画面の「応募の対象にする事業」と「応募書類に記載できる実績」。各 6 件まで。`target` は助成の対象に向くかの初期値
- `activities` の `stage`: 今の段階。`ACTIVITY_STAGES` (実施中・実証中・準備中・休止中・終了) のどれかか、分からなければ空文字。提供中・運営中・開催中などは実施中にそろえる
- `track` の `text` に書いた数字・年月 (回数・人数・年・月) は、すべて `quote` にある (サーバーで照合し、無いものは `dropped` に `value_not_in_quote` で捨てる)。`track` の `quote` は 100 字まで (ほかは 40 字)
- `dropped`: 照合で捨てた値 (`quote_not_found`=引用が本文に無い / `invalid_value`=値の形が違う / `value_not_in_quote`=値が引用と合わない)。画面には出さなくてよい

## POST /api/rank

入力:

```json
{
  "answers": { "legal_form": "特定非営利活動法人", "pref": "岡山県", "founded": "2025-04", "active_since": "2023-05", "employees": 0, "members": 8, "invested": false, "can_advance_money": false },
  "activities": "倉敷市の公民館で、月2回のこども食堂と…",
  "need": "食材の保存用の冷蔵庫と、学習支援の教材…"
}
```

- 画面からは `src/shared/results.ts` の `rankRequestOf(profile)` で作る (draft は `draftRequestOf(profile, programId)`)。`activities` は Profile の `activities` そのままではなく、`src/shared/profile.ts` の `activitiesText` が「入力欄の文 → 応募の対象にする事業 (チェックしたものだけ) → 団体のこれまでの実績」の順に 1 つの文にまとめる。チェックを外した事業は送らず、外したものがあるときだけ「応募の対象は、この一覧の事業だけである」と書く。事業と実績を入れても 5,000 字に収まるよう、画面の入力欄は `ACTIVITIES_INPUT_MAX` (2,000 字) まで
- `answers` は Profile の `answers` をそのまま (未入力は `null` か省略)。`activities` は 5,000 字、`need` は 2,000 字まで。どちらかは空でない
- 判定はサーバーで `src/shared/gate.ts` を使ってやり直す。候補は「条件に合う」「未判定」のうち、締切が過ぎていないもの (通年・未定を含む)。後払いで、費用の立て替えが難しいと答えた団体の制度 (応募はできる) も候補に入れない

出力 (`RankResponse`)。画面の「おすすめの制度」の 4 つの節のもとになる:

```json
{
  "picks": [
    {
      "id": "example-grant",
      "reasons": ["子どもの居場所づくりが支援の対象で、この団体のこども食堂の運営と合います", "助成金が先に支払われるため、費用の立て替えが不要です"],
      "lacking": ["学習支援の参加者数の推移をまとめる", "助成金で冷蔵庫を買う場合は、置き場所と管理の方法を決める"],
      "cases": [
        { "org": "NPO法人…", "orgType": "NPO法人", "year": 2025, "result": "採択", "what": "地域の子どもに食事と学びの場を出す", "similarity": "子どもの食事を地域で支える", "url": "https://…" }
      ]
    }
  ],
  "skips": [
    { "id": "other-grant", "reason": "後払いのため、費用の立て替えが必要です" }
  ],
  "peers": [
    {
      "org": "NPO法人…",
      "orgType": "NPO法人",
      "what": "子どもの食事と学習の居場所づくり",
      "awards": [
        { "programId": "example-grant", "year": 2025, "result": "採択", "amountYen": 500000, "url": "https://…" },
        { "programId": "another-award", "year": 2024, "result": "最終候補", "amountYen": null, "url": "https://…" }
      ]
    }
  ],
  "candidates": 143,
  "model": "claude-sonnet-5-6",
  "fallback": false
}
```

- `picks` (節 1「応募をおすすめする制度」と節 2「次回の募集に向けて準備する制度」): 勧める順に多くて 8 件。`id` は `programs.json` の制度の id (制度名・締切・金額は画面が programs.json から出す)。1 節と 2 節の分け方 (締切が確定か、予定・見込みか) は画面が programs.json の `dateBasis` で決める
- `reasons`: この団体に向く理由 (1〜3 文)。`skips` の `reason` と同じく、です・ます調で、文末の「。」と文の頭の「この制度は」は付けない (画面では制度名のすぐ下に出る)。利用者の団体は「この団体」と書く
- `lacking`: 画面の「応募までに準備すること」(0〜3 個)。「〜を決める」「〜をまとめる」のように、することの形で書く (モデルに頼む長さは 35 字まで。60 字を超えたら切る)
- `lacking` は制度ごとに固有のもの。3 つ以上の制度に同じ語が出たら、どの制度にも当てはまる決まり文句とみなしてサーバーが外す
- `cases`: 類似の採択事例 (0〜2 件)。`src/client/screens/Detail.tsx` の `SimilarCase` と同じ項目 (`what` は採択先の事業を自分たちの言葉で書いた 1 行、`similarity` は類似点、`url` は結果を確かめられる公式ページ。無ければ `null`)
- `skips` (節 4「今回は見送りをおすすめする制度」): 候補 (条件に合う・未判定) のうち、今回は勧めない制度と理由。多くて 6 件。`id` は候補にあり、`picks` に無いものだけ
- `peers` (節 3「類似する団体が採択された制度」): この団体と事業の近い採択先。近い順に多くて 4 団体。`what` は団体の事業を自分たちの言葉で書いた 1 行 (採択先の元の文を写さない)。`awards` はその団体が採択された制度 (programs.json にある制度だけ、年の新しい順に多くて 6 件。同じ制度・同じ年は 1 つ)。`result` は採択 / 受賞 / 最終候補、`amountYen` は採択の額 (分からなければ `null`)、`url` は結果を確かめられる公式ページ (採択先のデータの出典。モデルは URL を書かない)
- 画面は `awards` の制度ごとに、この団体が応募できるか (条件に合う / 未判定 / 立て替えが必要 / 対象外) を programs.json と判定 (`src/shared/gate.ts`) で出す。対象外の制度も返す (節 3 の表は対象外も並べる)
- 採択先の一覧そのものは返さない (`cases` は制度ごとに 2 件、`peers` は 4 団体まで)。同じ団体とみなすのは、法人の種類・法人格を除いた名前・都道府県が同じ行だけ (同じ名前の別の団体をまとめないため)。個人の採択は出さない
- 照合 (サーバー): `picks`・`skips` の id は候補にあるものだけ、`cases` の採択先はその制度についてモデルに渡したものだけ、`peers` はモデルに渡した団体だけ。理由がです・ます調でないもの、本日・明日・目前・あと◯日・締切が近い など作った日を前提にした言葉を含むもの、採択先の元の文の写しは捨てる (理由が 1 つも残らない制度は `picks` から外す)。「確認が必要です」で終わる見送りの理由も捨てる。言い切っていない理由 (「検討できます」で終わるなど) と、することの形でない `lacking` は、その制度に書き方の合うものがほかにあるときだけ外す。「先払いのため」は「助成金が先に支払われるため」に、「渡された情報」は「選ぶのに使った情報」に直す。写しの照合は、理由・不足している情報・事例の説明と類似点・見送りの理由・団体の説明の全部にかける (モデルに見せた採択先の文と 15 字以上同じ並びがあれば写し。団体の入力や制度の情報にもある並びは数えない)
- 結果は画面に保存され、見本は後日も読まれるので、文に作った日を前提にした言葉を使わない (締切は画面が日付で出す)
- 候補が 0 件のときは `picks: []`・`skips: []`・`peers: []`・`candidates: 0`・`model: ""` (モデルは呼ばない)

## POST /api/draft

1 つの API で「作る」と「修正する」を兼ねる。`draft` が無ければ作る、あれば修正する。

入力:

```json
{
  "programId": "example-grant",
  "orgName": "NPO法人よりみち食堂ネット",
  "answers": { "...": "rank と同じ" },
  "activities": "…",
  "need": "…",
  "draft": { "...": "前回の応答の draft をそのまま (修正のときだけ)" },
  "instruction": "1章が長いので、冒頭の3行で事業の内容が伝わるようにしてください",
  "material": "資料: 見積書.pdf\n添付した資料の文字 (30,000 字まで)",
  "prep": [
    { "item": "冷蔵庫の置き場所と管理の方法を決める", "text": "公民館の調理室に置き、当番が記録します。", "before": "" }
  ]
}
```

- `orgName`・`answers`・`activities`・`need` は `draftRequestOf(profile, programId)` で作る。`orgName` は任意 (Profile の `orgName`)。`instruction` は 2,000 字まで、修正のときは必須 (作るときは任意の要望)。`material` は任意で、添付した資料から画面がブラウザの中で取り出した文字 (`src/shared/material.ts` の `joinMaterial` が「資料: ファイル名」の見出しで区切ってつなぎ、上限に収める)。ファイルそのものは送らない
- `prep` は任意で、おすすめの画面の「応募までに準備すること」に団体が書いた内容 (30 件まで。`item` 300 字、`text`・`before` 各 1,000 字まで)。`src/shared/prep.ts` の `prepRequest` で作る。作るときも修正のときも、今の団体で書いてあるものを全部送る。別の団体で書いた内容は送らず、別の団体の下書きを修正するときは付けない
  - `item` は AI が書いた見出し (rank の `lacking`)。事実ではないので、照合の元に入れない。`text` が団体の書いた内容で、使ってよい事実になる
  - `before` は「入力を下書きに反映する」の修正で、今回反映する項目にだけ付ける。前に下書きに反映した内容で、足した項目は空。消した項目は `text` が空で `before` に前の内容が入る。モデルには「追加・変更・削除」として渡し、削除は、その内容にもとづく文を下書きから除く (書類に必要な事実だった所は要入力に戻す)
  - `before` は使ってよい事実に入れない。そこにだけある数字と、前の下書きにある `prep` の引用は、修正した段落に残れば印が付く
- `draft.programId` は `programId` と同じでなければならない
- 応募できない制度 (対象外) かどうかは、この API では調べない。新しく作らせないのは画面の側 (`src/shared/fit.ts` の `draftOffer`)。応募できない制度でも、作ってある下書きの修正は受け付ける
- 入力に無い事実 (数字・実績・人数・金額・日付・団体名・調査名) は作らせず、本文に `【相談件数】` のような要入力の語を置き、質問 (`questions`) にする

出力 (`DraftResponse`):

```json
{
  "draft": {
    "programId": "example-grant",
    "title": "地域の子どもの食事と学びを支える冷蔵庫と教材",
    "summary": "…",
    "headFlags": { "numbers": [], "names": [] },
    "sections": [
      {
        "key": "overview",
        "heading": "事業の概要",
        "paragraphs": [
          {
            "text": "倉敷市の公民館で、月2回のこども食堂を開いています。利用者は【利用者数】人です。",
            "kind": "blank",
            "quotes": [{ "text": "倉敷市の公民館で、月2回のこども食堂", "from": "activities" }],
            "blanks": ["利用者数"],
            "flags": { "numbers": [], "names": [], "quotes": [], "unsourced": false },
            "flagged": false
          }
        ]
      }
    ],
    "questions": [{ "q": "これまでの利用者は何人ですか", "why": "事業の概要に実績として書く", "section": "overview" }],
    "notes": ["…"]
  },
  "changes": [{ "section": "overview", "paragraph": 0, "before": "変更前の文", "after": { "...": "段落" } }],
  "reply": "1章の冒頭の2文で、対象者とサービスの内容が伝わるように修正しました。",
  "ask": "これまでの相談件数を教えてください。",
  "model": "claude-opus-5-6",
  "fallback": false
}
```

- 節は決まった 7 つが決まった順に必ず並ぶ: `overview` 事業の概要 / `problem` 解決したい課題 / `approach` 取り組みの内容 / `team` 実施体制 / `schedule` スケジュール / `budget` 資金の使い道 / `outcome` 期待する成果 (`SECTION_KEYS`・`SECTION_HEADINGS`)。制度ごとの様式は持たない
- 段落の `kind`: `fact`=入力の事実にもとづく / `plan`=これからの計画や考え (画面では「AI による提案です」と添える) / `blank`=要入力 (`【】`) を含む。`blanks` は `【】` の中の語 (黄のマーカーで示す)
- 段落の `quotes`: 根拠の文と、どの入力にあったか (`from`: `profile` 団体名と条件 / `activities` / `need` / `prep` 応募までに準備することに書いた内容 / `material` 資料 / `instruction` 依頼の文 / `program` 制度の情報)。画面の「出典」に使う
- 段落の `flags` (サーバーの照合の結果。`flagged: true` なら画面で印を付ける):
  - `numbers`: 入力に無い数字 (`【】` の中は数えない)
  - `names`: 入力に無い固有名 (モデルが挙げた固有名を照合した結果)
  - `quotes`: 入力に見つからない引用
  - `unsourced`: 事実の段落 (`fact`) なのに、確かめられる根拠が無い
- `headFlags`: 題とサマリーの照合 (数字と固有名)
- `questions`・`notes`・`reply`・`ask` の「渡された情報」は、サーバーが「下書きに使った情報」に直す (本文は直さない)
- モデルに渡す制度の情報は、制度名・概要・金額・支払いの時期・締切・対象の分野・応募の前に必要なこと (共同応募など)
- 修正のとき: 変わるのは `changes` に挙がった段落だけ (末尾に段落を足すこともある。そのときは `before: null`)。`draft` は修正を当てた後の全体なので、そのまま保存して次の修正に渡す。`before` は文だけなので、画面の「元に戻す」は、送る前の下書きの段落 (出典と印つき) で戻す (`src/shared/draftDoc.ts`)。題とサマリーの変更は `changes` に入らないので、送る前の下書きと比べる。`reply` は何をどう直したか、`ask` は次に聞くとよいこと
- 前の下書きで印の付いた数字・固有名は、修正しても入力で確かめられるまで印が残る

## 手元の開発

- モデルの鍵: `.dev.vars` に `ANTHROPIC_API_KEY=…` を書く (git に入らない)。本番は Worker の secret `ANTHROPIC_API_KEY`
- 採択先のデータ: `WINNERS_JSON=ファイルの場所 scripts/put-winners.sh` で手元の R2 に入れる (`--remote` で本番のバケット)。元のファイルは非公開で、このリポには入れない
- 設定 (`cloudflare.config.ts` の `env`): `MODEL_READ`・`MODEL_RANK`・`MODEL_DRAFT` は系統 (`sonnet` か `opus`) だけ。版は Worker が models.list から一番新しいものを選び、6 時間持つ。`DAILY_LIMIT_USD` は 1 日の額の上限 (既定 5)
- 使った額と回数は Durable Object `Ledger` (SQLite) が持つ。IP は日ごとの塩を付けたハッシュだけを持ち、塩と回数は日本時間の日付が変わったら alarm で消す (その後に誰も使わなくても残らない)。額の記録に IP は入らず、90 日残す
- Workers Logs に残すのは自前の記録 (入力の中身・URL・IP を含まない) だけ。呼び出しごとの自動の記録 (invocation logs) と traces は、要求の IP などが残りうるので止めてある (`cloudflare.config.ts` の `observability`)
- 失敗した呼び出しの額 (`worker/claude.ts` の `failureCost`): 応答の前に HTTP の状態つきで断られた (429・529 など) ときは 0。最後まで届いた応答 (解析の失敗・max_tokens) は usage から数える。出力の途中で切れた (途中の error の行・通信の切断) ときと接続のエラーは、どこまで課金されたかが分からないので、確保した見込みの額のまま精算する
