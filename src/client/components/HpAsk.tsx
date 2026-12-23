// 読み取った内容で、手で直した団体の情報を置き換えてよいかを聞く部品。入口の画面 (Main.tsx) と、上の帯の知らせ (JobBar.tsx) で使う
import { acceptHp } from "../jobs.ts";

export function HpAsk({ dark = false, onKeep }: { dark?: boolean; onKeep: () => void }) {
	return (
		<div class="jobs-ask">
			<p>読み取った内容に置き換えると、手で直した団体の情報は残りません。</p>
			{/* 青黒の地の上では、塗りのボタンが地に紛れるので、どちらも枠のボタンにする */}
			<button type="button" class={dark ? "btn btn2" : "btn"} onClick={acceptHp}>
				置き換えて内容を確認する
			</button>
			<button type="button" class="btn btn2" onClick={onKeep}>
				今の情報のまま使う
			</button>
		</div>
	);
}
