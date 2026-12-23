// 「おすすめの制度を見る」を押した意図を、団体の情報の画面からおすすめの画面へ 1 回だけ渡す。
// URL や履歴に入れない (再読み込みや「戻る」で、もう一度 AI を呼ばないように)
let requested = false;

/** おすすめの画面へ移る直前に呼ぶ */
export function requestPlan(): void {
	requested = true;
}

/** おすすめの画面が開いたときに 1 回呼ぶ。読むと消える */
export function takePlanRequest(): boolean {
	const r = requested;
	requested = false;
	return r;
}
