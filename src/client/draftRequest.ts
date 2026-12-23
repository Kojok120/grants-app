// 「下書きを作る」を押した意図を、おすすめ・制度の詳細の画面から下書きの画面へ 1 回だけ渡す (planRequest.ts と同じ考え)。
// URL や履歴に入れない (再読み込みや「戻る」で、もう一度 AI を呼ばないように)。どの制度で押したかも一緒に持つ
let requested: string | null = null;

/** 下書きの画面へ移る直前に呼ぶ */
export function requestDraft(programId: string): void {
	requested = programId;
}

/** 下書きの画面が開いたときに 1 回呼ぶ。読むと消える (別の制度で押した意図も消える) */
export function takeDraftRequest(programId: string): boolean {
	const r = requested === programId;
	requested = null;
	return r;
}
