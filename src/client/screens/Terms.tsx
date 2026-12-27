// 制度のデータの項目 (/terms)。配っている JSON-LD の項目の URL (/terms#締切の区分 など) の行き先。
// 項目の名前と意味は src/shared/terms.ts
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { readTerm, SCHEMA_ROWS, TERM_GROUPS, TERMS_URL } from "../../shared/terms.ts";
import "./Terms.css";

/** 上の帯と、開いた行のあいだの空き (px) */
const GAP = 16;

export function Terms() {
	const hit = useHashTerm();
	return (
		<main class="desk">
			<article class="paper">
				<div>
					<h1>制度のデータの項目</h1>
					<p class="tm-lead">
						助成金・補助金・賞などの制度について公開しているデータ（CSVとJSON-LD）の、項目の意味をまとめています。データのダウンロードと利用条件は「<a href="/about">このサイトについて</a>」にあります。
					</p>
					<p class="tm-lead">
						応募の条件の値が空のとき（JSON-LDでは項目そのものがないとき）は、「条件がない」場合と「条件を読み取れなかった」場合の両方があります。空の値を「条件なし」として扱わないでください。
					</p>
				</div>
				{TERM_GROUPS.map((g) => (
					<section key={g.title} class="tm-sec">
						<h2>{g.title}</h2>
						<Table heads={[["項目", "38%"], ["意味", "62%"]]}>
							{g.rows.map((r) => (
								<Row key={r.names[0]} names={r.names} hit={hit}>
									<td data-l="意味">{r.meaning.length === 1 ? r.meaning[0] : <div class="st">{r.meaning.map((m) => <span key={m}>{m}</span>)}</div>}</td>
								</Row>
							))}
						</Table>
					</section>
				))}
				<section class="tm-sec">
					<h2>schema.orgの語彙を使っている項目</h2>
					<p>JSON-LDでは、制度名・実施者・公式ページ・確認した文書に、schema.orgの語彙を使っています。種類はCSVだけにあります。</p>
					<p>賞や委託なども含めて、制度はすべてMonetaryGrant（助成金）として書いています。助成金かどうかは、CSVの「種類」で確かめてください。</p>
					<Table heads={[["CSVの項目", "24%"], ["JSON-LDの項目", "36%"], ["意味", "40%"]]}>
						{SCHEMA_ROWS.map((r) => (
							<Row key={r.name} names={[r.name]} hit={hit}>
								<td data-l="JSON-LDの項目">{r.jsonld}</td>
								<td data-l="意味">{r.meaning}</td>
							</Row>
						))}
					</Table>
					<p>ほかの項目は、JSON-LDでは、このページのURLに「#」と項目の名前を付けたURLで表しています（例：{TERMS_URL}締切の区分）。</p>
				</section>
			</article>
		</main>
	);
}

const Table = ({ heads, children }: { heads: [name: string, width: string][]; children: ComponentChildren }) => (
	<table class="t">
		<thead>
			<tr>
				{heads.map(([name, width]) => (
					<th key={name} scope="col" style={{ width }}>
						{name}
					</th>
				))}
			</tr>
		</thead>
		<tbody>{children}</tbody>
	</table>
);

const Row = ({ names, hit, children }: { names: string[]; hit: string | null; children: ComponentChildren }) => (
	<tr class={hit !== null && names.includes(hit) ? "tm-hit" : undefined}>
		<th scope="row">
			<div class="tm-names">
				{names.map((n) => (
					<span key={n} id={n} aria-current={n === hit ? "true" : undefined}>
						{n}
					</span>
				))}
			</div>
		</th>
		{children}
	</tr>
);

/** URL の # が指す項目。開いたとき・# が変わったとき・戻る/進むのたびに、その行を上の帯のすぐ下に出す */
function useHashTerm(): string | null {
	// 同じ項目をもう一度開いたときも行へ移るように、名前でなく入れ物ごと替える
	const [at, set] = useState(() => ({ name: readTerm(location.hash) }));
	const first = useRef(true);
	useLayoutEffect(() => {
		const f = () => set({ name: readTerm(location.hash) });
		addEventListener("popstate", f);
		return () => removeEventListener("popstate", f);
	}, []);
	useLayoutEffect(() => {
		const opened = first.current;
		first.current = false;
		if (at.name === null) {
			// 無い名前なら先頭を出す。# が無いときの位置は、ブラウザの「戻る」と navigate に任せる
			if (!opened && location.hash !== "") scrollTo(0, 0);
			return;
		}
		return showRow(at.name);
	}, [at]);
	return at.name;
}

/** 項目の行を上の帯のすぐ下に出す。返り値は、後からの位置の直しをやめる関数 */
function showRow(name: string): () => void {
	const go = () => {
		const el = document.getElementById(name);
		const row = el?.closest("tr");
		if (!el || !row) return;
		// 帯の高さは、幅と知らせの有無で変わる。まとめた行では、名前でなく行の上端を合わせる (意味の文が上にあるため)。
		// ブラウザも # の名前へ自分で移ることがある (読み込みの後や「戻る」)。同じ位置に止まるように、scrollTo でなく余白で決める
		const bar = document.querySelector(".top")?.getBoundingClientRect().height ?? 0;
		el.style.scrollMarginTop = `${bar + GAP + el.getBoundingClientRect().top - row.getBoundingClientRect().top}px`;
		el.scrollIntoView();
	};
	let live = true;
	const start = () => {
		if (!live) return;
		go();
		// 書体が届くと行の折り返しが変わって位置がずれる。まだ動かしていなければ合わせ直す
		const y = scrollY;
		void document.fonts.ready.then(() => {
			if (live && scrollY === y) go();
		});
	};
	start();
	// Safari は CSS が届く前に描き始めるので、読み込みが終わってから決め直す
	if (document.readyState !== "complete") addEventListener("load", start, { once: true });
	return () => {
		live = false;
	};
}
