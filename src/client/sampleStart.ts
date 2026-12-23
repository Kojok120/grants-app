// 入口の「見本の団体で試す」。見本 (大きい) を読み込むあいだに、別の画面へ移る・ホームページの読み取りを始めるなど、ほかのことをしたら、
// 読み終えても見本に切り替えない (後から勝手に画面が替わるのを防ぐ)

export interface SampleStart<T> {
	/** 読み込み、終わったら done。待つあいだに cancel されたら、done も failed も呼ばない。続けて押したときは最後の 1 回だけ */
	start(done: (sample: T) => void, failed: () => void): void;
	cancel(): void;
}

export function createSampleStart<T>(load: () => Promise<T>): SampleStart<T> {
	let turn = 0;
	return {
		start(done, failed) {
			const mine = ++turn;
			load().then(
				(s) => {
					if (mine === turn) done(s);
				},
				() => {
					if (mine === turn) failed();
				},
			);
		},
		cancel() {
			turn++;
		},
	};
}
