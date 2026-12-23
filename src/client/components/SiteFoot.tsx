import "./SiteFoot.css";

/** 画面の下の帯。全部の画面に出す (app.tsx に 1 か所だけ置く)。here: このサイトについての画面 */
export function SiteFoot({ here }: { here: boolean }) {
	return (
		<footer class="sitefoot">
			{here ? <span aria-current="page">このサイトについて</span> : <a href="/about">このサイトについて</a>}
			<span>応募の前に、公式サイトと募集要項で条件を確認してください。</span>
		</footer>
	);
}
