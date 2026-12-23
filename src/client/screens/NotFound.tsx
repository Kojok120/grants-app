// ページが見つかりません
import "./NotFound.css";

export function NotFound() {
	return (
		<main class="desk">
			<article class="paper nf-paper">
				<div>
					<h1>ページが見つかりません</h1>
					<p class="nf-lead">URLが間違っているか、ページが削除された可能性があります。</p>
				</div>
				<div class="nf-go">
					<a class="btn" href="/">
						トップページを開く
					</a>
					<a class="btn btn2" href="/search">
						制度を探す
					</a>
				</div>
			</article>
		</main>
	);
}
