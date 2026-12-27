// このサイトについて (/about)。
// 件数と時点は programs.json から、回数とページ数は Worker と同じ定義 (src/shared/api.ts) から出す。文字で書かない
import type { ComponentChildren } from "preact";
import { dataSummary } from "../../shared/about.ts";
import { HP_MAX_PAGES, IP_LIMITS } from "../../shared/api.ts";
import { DATA_VERSION, PROGRAMS } from "../data.ts";
import { SITE_LINKS } from "../siteLinks.ts";
import { AboutErase } from "./AboutErase.tsx";
import "./About.css";

export function About() {
	return (
		<main class="desk">
			<article class="paper">
				<div>
					<h1>このサイトについて</h1>
					<p class="ab-lead">団体や会社の情報から、応募できる助成金・補助金・賞を提案し、応募書類の下書きを作成するサイトです。無料で利用できます。</p>
				</div>
				<section class="ab-sec">
					<h2>応募の前に確認してほしいこと</h2>
					<ul>
						<li>応募の条件、締切、金額は変わることがあります。応募の前に、公式サイトと募集要項で確認してください。</li>
						<li>AIが作成した文章には、誤りが含まれることがあります。提出の前に、内容を確認して修正してください。</li>
						<li>このサイトは、制度の実施団体とは関係がありません。採択を保証するものでもありません。</li>
					</ul>
				</section>
				<ProgramData />
				<Ai />
				<Privacy />
				<Reuse />
				<Contact />
			</article>
		</main>
	);
}

const Out = ({ href, children }: { href: string; children: ComponentChildren }) => (
	<a href={href} target="_blank" rel="noopener noreferrer">
		{children}
	</a>
);

const Item = ({ name, children }: { name: string; children: ComponentChildren }) => (
	<div>
		<dt>{name}</dt>
		<dd>{children}</dd>
	</div>
);

function ProgramData() {
	const d = dataSummary(PROGRAMS, DATA_VERSION);
	const rows: [string, number][] = [
		["すべて照合済み", d.checks.checked],
		["一部を照合済み", d.checks.partial],
		["未照合", d.checks.unchecked],
		["公式サイトに条件の記載がない", d.checks.none],
	];
	return (
		<section class="ab-sec">
			<h2>制度のデータ</h2>
			<p>
				助成金、補助金、賞など{d.total}件の制度を収録しています（{d.asOf}時点）。応募の条件は、AIが制度ごとに調べて整理しました。その内容を、別のAIが公式サイトや募集要項から読み取った内容と照合しています。人による確認はしていません。
			</p>
			<p>
				照合の状況は次のとおりです。「照合済み」は、根拠となる記載が公式サイトや募集要項に見つかり、内容が合っていることを表します。「未照合」は、根拠となる記載をまだ見つけられていないことを表します。
			</p>
			<table class="t">
				<thead>
					<tr>
						<th scope="col" style={{ width: "70%" }}>
							応募の条件の照合
						</th>
						<th scope="col" style={{ width: "30%" }}>
							制度の数
						</th>
					</tr>
				</thead>
				<tbody>
					{rows.map(([name, n]) => (
						<tr key={name}>
							<th scope="row">{name}</th>
							<td data-l="制度の数" class="ab-num">
								{n}件
							</td>
						</tr>
					))}
				</tbody>
			</table>
			<p>
				条件ごとの照合の状況は、各制度の詳細で見られます。締切のうち{d.estimated}件は、前回の締切日をもとにした目安です。該当する締切には「目安」と表示しています。
			</p>
		</section>
	);
}

const AI_USES = [
	{ name: "ホームページの読み取り", sends: `入力されたURLのホームページの文章（最大${HP_MAX_PAGES}ページ）`, limit: IP_LIMITS["read-hp"] },
	{ name: "おすすめの制度の選定", sends: "団体の情報", limit: IP_LIMITS.rank },
	{ name: "応募書類の下書きの作成と修正", sends: "団体の情報、「応募までに準備すること」に入力した内容、作成済みの下書き、修正の依頼、添付した資料の文章", limit: IP_LIMITS.draft },
];

function Ai() {
	return (
		<section class="ab-sec">
			<h2>AIの使い方</h2>
			<p>次の{AI_USES.length}つの機能で、Anthropic社のAI「Claude」を使っています。</p>
			<table class="t">
				<thead>
					<tr>
						<th scope="col" style={{ width: "30%" }}>
							AIを使う機能
						</th>
						<th scope="col" style={{ width: "48%" }}>
							AIに送信する情報
						</th>
						<th scope="col" style={{ width: "22%" }}>
							1日に使える回数
						</th>
					</tr>
				</thead>
				<tbody>
					{AI_USES.map((u) => (
						<tr key={u.name}>
							<th scope="row">{u.name}</th>
							<td data-l="AIに送信する情報">{u.sends}</td>
							<td data-l="1日に使える回数" class="ab-num">
								{u.limit}回
							</td>
						</tr>
					))}
				</tbody>
			</table>
			<p>
				応募の条件に合うかどうかは、AIではなくプログラムで判定しています。おすすめの制度は、条件に合う制度と、条件に合うかどうかを判定できなかった制度の中から、団体の事業に合うものをAIが選びます。費用の立て替えが難しいと回答した場合、後払いで立て替えが必要な制度は、おすすめに入れません。
			</p>
			<p>回数は、同じインターネット回線を使う人の合計で数えます。サイト全体の1日の上限に達した場合は、回数が残っていても使えません。どちらも翌日の0時に元に戻ります。</p>
			<p>下書きに含まれる数字や名前が、ホームページや入力された情報にあるかを、プログラムで照合しています。見つからないものには「要確認」と表示します。</p>
		</section>
	);
}

function Privacy() {
	return (
		<section class="ab-sec">
			<h2>入力した情報の扱い</h2>
			<dl class="ab-dl">
				<Item name="保存する場所">
					団体の情報、おすすめの結果、「応募までに準備すること」に入力した内容、下書きは、お使いのブラウザにだけ保存します。サーバーには保存しません。別のパソコンやスマホでは表示されません。
				</Item>
				<Item name="添付した資料">資料から取り出した文章を、下書きの修正を依頼したときにAIへ送信します。ファイルそのものは送信も保存もしません。</Item>
				<Item name="AIへ送信した情報">
					Anthropic社は、受け取った情報をAIの学習に使わず、30日以内に削除すると公表しています（規約違反の疑いがある場合などを除く）。
					<span class="ab-lk">
						<Out href="https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training">学習についての説明（英語）</Out>
						<Out href="https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data">保存期間についての説明（英語）</Out>
					</span>
				</Item>
				<Item name="個人情報">入力した情報や資料の文章はAIへ送信されるため、氏名や連絡先などの個人情報は含めないでください。</Item>
				<Item name="IPアドレス">
					1日の利用回数を数えるため、IPアドレス（インターネットに接続するときに使われる番号）を別の値に変換して記録し、翌日に削除します。バックアップからも30日以内に消えます。
				</Item>
				<Item name="外部のサービス">文字の表示にGoogle Fontsを使っているため、IPアドレスなどがGoogle社に送信されます。アクセス解析は使っていません。</Item>
			</dl>
			<AboutErase />
		</section>
	);
}

function Reuse() {
	const { repo } = SITE_LINKS;
	return (
		<section class="ab-sec">
			<h2>データとプログラムの利用</h2>
			<dl class="ab-dl">
				<Item name="制度のデータの利用条件">
					出典を記載すれば、複製、加工、商用利用ができます（CC BY 4.0）。
					<br />
					出典の記載例：サイト「助成金太郎」の制度のデータ（kojok、CC BY 4.0）
					<span class="ab-lk">
						<a href="/data/programs.csv" download="programs.csv">
							CSVをダウンロード
						</a>
						<a href="/data/programs.jsonld" download="programs.jsonld">
							JSON-LDをダウンロード
						</a>
						<a href="/terms">データの項目の意味</a>
						<Out href="https://creativecommons.org/licenses/by/4.0/deed.ja">CC BY 4.0の説明</Out>
					</span>
				</Item>
				{/* ソースコードの場所を示せないうちは、公開しているとは書かない */}
				{repo !== null && (
					<Item name="プログラムの利用条件">
						オープンソースのライセンス「AGPL-3.0」で公開しています。ライセンスの条件に従って、利用や改変ができます。
						<span class="ab-lk">
							<Out href={repo}>GitHubでソースコードを見る</Out>
						</span>
					</Item>
				)}
				<Item name="使用しているソフトウェアと書体">
					Preact、Zod、fflate、Anthropic SDK、PDF.js、IBM Plex Sans JP、BIZ UDPMincho
					<span class="ab-lk">
						<Out href="/licenses.txt">ライセンスの全文を見る</Out>
					</span>
				</Item>
			</dl>
		</section>
	);
}

function Contact() {
	const { form, issues } = SITE_LINKS;
	const formLink = form !== null && <Out href={form}>お問い合わせフォーム</Out>;
	const issueLink = issues !== null && <Out href={issues}>GitHubのIssue</Out>;
	return (
		<section class="ab-sec">
			<h2>{formLink || issueLink ? "運営者と連絡先" : "運営者"}</h2>
			<p>
				kojok（個人）が開発、運営しています。
				{(formLink || issueLink) && <>データの誤りや不具合は、{formLink || issueLink}でお知らせください。</>}
				{formLink && issueLink && <>{issueLink}でも受け付けています。</>}
			</p>
		</section>
	);
}
