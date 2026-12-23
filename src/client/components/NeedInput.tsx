import { ANSWER_LABELS } from "../../shared/answers.ts";
import type { AnswerKey } from "../../shared/gate.ts";

/** 入力すれば判定が決まる項目。黄のマーカーは入力や準備が必要な所だけに使う */
export function NeedInput({ keys }: { keys: readonly AnswerKey[] }) {
	return <span class="mark">要入力：{keys.map((k) => ANSWER_LABELS[k]).join("、")}</span>;
}
