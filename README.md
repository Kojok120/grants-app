# 助成金太郎（じょせいきんたろう）

団体や会社のホームページのURLを入力すると、応募できる助成金・補助金・賞を探し、応募書類の下書きまで作るWebアプリです。無料で使えます。

https://grants.kojok.dev

## できること

1. ホームページのURLを入力すると、AIが団体の情報（所在地、法人の種類、事業、実績など）を読み取ります。読み取った内容には、根拠になった文章とページを付けます。ホームページがない場合は、手で入力できます。
2. 収録した220件の制度について、応募の条件に合うかをプログラムで判定します。
3. 条件に合う制度と、判定できなかった制度の中から、事業に合うものをAIが選び、理由を付けます。
4. 応募書類の下書きをAIが作ります。入力やホームページにない情報は「要入力」と表示し、数字や名前が元の情報にあるかをプログラムで照合します。下書きはWordで保存できます。
5. 応募の日程をまとめて表示し、カレンダーに取り込めます。

入力した情報と下書きは、使っている人のブラウザにだけ保存し、サーバーには保存しません。AIで処理するときは、ホームページの文章、団体の情報、添付した資料の文章などを、Anthropic社のAI「Claude」に送ります。

## 制度のデータ

助成金、補助金、賞など220件の制度について、制度名、実施者、締切、応募できる団体の種類、対象の地域、支払いの時期、公式ページなどを、CSVとJSON-LDで公開しています（2026年12月23日時点）。

出典を記載すれば、複製、加工、商用利用ができます（CC BY 4.0）。記載例：サイト「助成金太郎」の制度のデータ（kojok、CC BY 4.0）

- [public/data/programs.csv](public/data/programs.csv)
- [public/data/programs.jsonld](public/data/programs.jsonld)

162件の制度には、過去の採択先・受賞者を公開しているページへのリンクも入れています。採択された団体の一覧は、転載してよいか確認できていないため、このリポジトリには入れていません。

応募の条件は、AIが調べて整理し、別のAIが公式サイトや募集要項と照合したものです。人による確認はしていません。応募の前に、公式サイトと募集要項を確認してください。

## 技術構成

- 画面: Vite、Preact（`src/client/`）
- 条件の判定、日程の計算、Wordの作成など: 画面とサーバーの両方で使うTypeScriptの関数（`src/shared/`）
- API: Cloudflare Workers（`worker/`）。入出力は [docs/api.md](docs/api.md) にあります
- AI: AnthropicのClaude

## ローカルで動かす

Node.js 24以上とpnpmが必要です。

```sh
pnpm install
pnpm dev
```

これだけで、制度の検索、日程の表示、架空の団体を使った見本の結果の閲覧ができます。

自分の団体で試すには、次の2つも必要です。

- **AnthropicのAPIキー**: リポジトリの直下に`.dev.vars`を作り、`ANTHROPIC_API_KEY=…`と書きます。利用料がかかります。
- **採択先のデータ**: AIがおすすめの制度を選ぶときに使います。このリポジトリには入れていないため、自分で用意してください。形式は`worker/lib/rank.ts`の`WinnersFileSchema`にあります。用意したら、`WINNERS_JSON=ファイルの場所 scripts/put-winners.sh`で取り込みます。

テスト、型チェック、ビルドは次のとおりです。

```sh
pnpm test
pnpm typecheck
pnpm build
```

自分のCloudflareアカウントで公開する場合は、`cloudflare.config.ts`の`domains`を自分のドメインに変え、環境変数`CLOUDFLARE_ACCOUNT_ID`にアカウントのIDを入れて、`pnpm run deploy`を実行します。

## ライセンス

- プログラム: [AGPL-3.0](LICENSE)
- 制度のデータ（`public/data/`、`src/data/programs.json`、`src/data/ahead.json`）: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja)

## 連絡先

kojok（個人）が開発、運営しています。データの誤りや不具合は、[お問い合わせフォーム](https://docs.google.com/forms/d/e/1FAIpQLSe7uBvpG2dncwJJpJAPGvif3DSgb5MCy0PY1mGBnNJQG_Rj7A/viewform)か[Issue](https://github.com/Kojok120/grants-app/issues)でお知らせください。
