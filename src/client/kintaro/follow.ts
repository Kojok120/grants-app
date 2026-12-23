// 届くのを待つ動き。次に決まる行の前で待ち、決まったら「!」、次の行へ。間が空いたら近くの線を少し回る。
// どの繰り返しも、必ず 1 コマは待つ (待たずに回り続けると、画面が固まる)
import { along, distance, nearby, type Span } from "./motion.ts";
import type { Box, Line, Runner } from "./runner.ts";

const between = (a: number, b: number): number => a + Math.random() * (b - a);
const pickOne = <T>(xs: readonly T[]): T | undefined => xs[Math.floor(Math.random() * xs.length)];

/** lines のうち、いま見えていて測れるもの */
const openLines = (r: Runner, lines: () => readonly Line[]): { line: Line; span: Span }[] =>
	lines().flatMap((line) => {
		const span = r.sees(line) ? r.at(line) : null;
		return span ? [{ line, span }] : [];
	});

/** 線へ行って、sec 秒のぞく。news が真になるか、線が見えなくなったらやめる */
export async function visit(r: Runner, line: Line, f: number, sec: number, news: () => boolean): Promise<void> {
	await r.nextFrame();
	if (news() || !r.sees(line)) return;
	await r.travel(line, f);
	await r.until(() => news() || !r.sees(line), "look", sec);
}

/** 近くの線を 1 本回る。rest は、lines に無くても立ち止まってよい要素 (次に決まる行) */
export async function stroll(r: Runner, lines: () => readonly Line[], news: () => boolean, rest?: Box): Promise<void> {
	await r.nextFrame();
	if (news()) return;
	const on = r.ground;
	const open = openLines(r, lines);
	const next = pickOne(nearby(open.filter((x) => x.line.el !== on?.el), r.look, r.look.size));
	if (next) {
		const right = r.look.x < along(next.span, 0.5);
		return visit(r, next.line, right ? between(0.66, 0.92) : between(0.12, 0.4), between(2, 3.2), news);
	}
	// 近くに別の線が無ければ、同じ線の反対の側へ
	const here = on && r.sees(on) ? r.at(on) : null;
	if (on && here && (on.el === rest || open.some((x) => x.line.el === on.el))) {
		await r.runTo(along(here, r.look.x < along(here, 0.5) ? between(0.68, 0.84) : between(0.16, 0.34)));
		return r.until(() => news() || !r.sees(on), "look", between(2.4, 3.6));
	}
	const nearest = open.sort((a, b) => distance(r.look, a.span) - distance(r.look, b.span))[0];
	if (nearest) return visit(r, nearest.line, 0.6, 2.4, news);
	// 立ち止まれる所が見えていなければ、画面の外で待つ
	await hide(r, () => news() || openLines(r, lines).length > 0);
}

/** 画面の外へ出て、cond が真になるまで待つ */
export async function hide(r: Runner, cond: () => boolean): Promise<void> {
	if (!r.isOut()) await r.runOff(1);
	r.standOn(null);
	await r.until(cond, "stand");
}

/** 次に決まる行 */
export interface Spot {
	line: Line;
	/** 立つ所 (左の端からの割合) */
	at: number;
	/** 乗って待っていた行が決まったか */
	decided: () => boolean;
}
export interface Follow {
	/** 届いた数。答え直しで減ることも、一度に何件も増えることもある */
	count: () => number;
	/** 次に決まる行。今は無ければ null */
	next: () => Spot | null;
	/** 立ち止まってよい線 */
	lines: () => readonly Line[];
}

/** 画面を離れるまで続ける */
export async function follow(r: Runner, { count, next, lines }: Follow): Promise<never> {
	// 始めたときからある分には「!」を出さない
	let known = count();
	const news = () => count() !== known;
	await stroll(r, lines, news);
	for (;;) {
		await r.nextFrame();
		const spot = next();
		if (!spot || !r.sees(spot.line)) {
			await stroll(r, lines, news);
			known = count();
			continue;
		}
		await r.travel(spot.line, spot.at);
		await r.until(() => news() || !r.sees(spot.line), "look", 8);
		if (!news()) {
			await stroll(r, lines, news, spot.line.el);
			continue;
		}
		const more = count() > known;
		known = count();
		if (more && spot.decided()) await r.found(1);
	}
}
