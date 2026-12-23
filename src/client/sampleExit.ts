// 見本の帯の「自分の団体で試す」の行き先を決める純粋関数
import type { Route } from "./router.ts";

/** 自分の団体のおすすめの結果があればその画面、団体の情報だけならその画面、どちらも無ければ入口 (おすすめは団体の情報が無いと出せない) */
export function sampleExitTo(own: { profile: boolean; rank: boolean }): Route {
	if (!own.profile) return { name: "main" };
	return { name: own.rank ? "plan" : "profile" };
}
