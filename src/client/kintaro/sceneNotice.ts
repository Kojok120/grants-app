// 下書きができた知らせ。書類を持って上の帯の線を走ってきて、知らせの中へ入り、止まった絵に替わる。知らせそのものは先に出ている
import { RUN_SPEED } from "./motion.ts";
import { bottom } from "./runner.ts";
import { need, type Scene } from "./stage.ts";

/** 知らせの中の絵に入るときの大きさ (JobBar.css の .jobs-kt の幅と同じ) */
const SEATED = 35;
/** 左にこれだけ空きが無ければ、右から走ってくる (狭い画面では知らせが左の端から始まる) */
const ROOM = 120;

export const noticeScene: Scene = async (stage) => {
	const { phone } = stage;
	const seat = bottom(need(stage, "still"));
	const r = stage.enter({ size: phone ? 44 : 50, prop: "paper", speed: phone ? RUN_SPEED.noticePhone : RUN_SPEED.notice });
	const center = () => {
		const at = r.at(seat);
		return at && (at.x0 + at.x1) / 2;
	};
	const x = center() ?? 0;
	const fromRight = x < ROOM;
	r.place(bottom(stage.floor, { lift: 1 }), fromRight ? r.width() + 40 : -40);
	await r.runTo(fromRight ? x + 26 : x - 46, { brake: false });
	await r.jumpTo(seat, center() ?? x, { size: SEATED, low: true });
	await r.found(0.9);
	stage.hideStill(false);
	r.remove();
};
