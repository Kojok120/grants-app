import { test } from "node:test";
import assert from "node:assert/strict";
import type { ProgressWith } from "../src/client/api.ts";
import { excludedReasons, filterText, picksDone, rankWaitView } from "../src/client/rankWait.ts";
import type { Progress, RankPreview } from "../src/shared/api.ts";
import type { CandidateFilter } from "../src/shared/catalog.ts";

const FILTER: CandidateFilter = {
	programs: 220,
	candidates: 156,
	undecided: 5,
	excluded: { count: 41, reasons: [{ key: "prefs", count: 35 }, { key: "min_employees", count: 4 }, { key: "min_age_years", count: 1 }, { key: "min_members", count: 1 }] },
	advance: 7,
	closed: 16,
};
const at = (p: Progress, picks = 0, skips = 0, peers = 0): ProgressWith<RankPreview> => ({
	...p,
	content: {
		filter: FILTER,
		provisional: {
			picks: Array.from({ length: picks }, (_, i) => ({ id: `p${i}`, reasons: ["r"] })),
			skips: Array.from({ length: skips }, (_, i) => ({ id: `s${i}`, reason: "r" })),
			peers: Array.from({ length: peers }, (_, i) => ({ org: `o${i}`, orgType: null, what: "w", awards: [] })),
		},
	},
});
const writing = (done: number): Progress => ({ stage: "writing", done, total: 10 });
const brief = (p: ProgressWith<RankPreview> | null) => rankWaitView(p).steps.map((s) => (s.count ? `${s.state}:${s.count}` : s.state));

test("rank の段階: 絞る → 選ぶ → 見送りと類似する団体。3 つ目は、勧める制度を書き終えてから結果が出るまで (照合を含む)", () => {
	assert.deepEqual(brief(null), ["now", "todo", "todo"]);
	assert.deepEqual(brief(at({ stage: "candidates", done: 156, total: 220 })), ["now:156件が残りました", "todo", "todo"]);
	assert.deepEqual(brief(at({ stage: "thinking" })), ["done:156件が残りました", "now", "todo"]);
	assert.deepEqual(brief(at(writing(3), 3)), ["done:156件が残りました", "now:3件目まで選びました", "todo"]);
	assert.deepEqual(brief(at(writing(8), 8)), ["done:156件が残りました", "done:8件を選びました", "now"]);
	assert.deepEqual(brief(at(writing(10), 8, 6, 4)), ["done:156件が残りました", "done:8件を選びました", "now"]);
	assert.deepEqual(brief(at({ stage: "verify" }, 8, 6, 4)), ["done:156件が残りました", "done:8件を選びました", "now"]);
});

test("rank の段階: 選ぶ数より少なく選んだときは、見送りが届いたところで 3 つ目に進む", () => {
	assert.equal(picksDone(at(writing(5), 5)), false);
	assert.equal(picksDone(at(writing(5), 5, 1)), true);
	assert.deepEqual(brief(at(writing(5), 5, 1)), ["done:156件が残りました", "done:5件を選びました", "now"]);
	assert.equal(picksDone(at({ stage: "verify" }, 5)), true);
});

test("rank の棒と読み上げ: 進むほど伸び、答え直しで戻る。中身の無い行でも止まらない", () => {
	const views = [null, at({ stage: "candidates", done: 156, total: 220 }), at({ stage: "thinking" }), at(writing(4), 4), at(writing(8), 8), at(writing(9), 8, 6), at({ stage: "verify" }, 8, 6, 4)].map(rankWaitView);
	assert.deepEqual(views.map((v) => Math.round(v.ratio * 100)), [0, 5, 5, 45, 85, 93, 100]);
	assert.equal(new Set(views.map((v) => v.announce)).size, 3);
	const back = rankWaitView(at({ stage: "thinking" }));
	assert.deepEqual([back.ratio, back.steps[1]?.count], [0.05, ""]);
	assert.deepEqual(brief({ ...writing(3), content: null } as ProgressWith<RankPreview>), ["done", "now", "todo"]);
});

test("対象外の理由: 多い 3 つと「ほか」。設立からの年数は合わせて数え、0 件は出さず、知らない key は「ほか」", () => {
	const text = (rs: { key: string; count: number }[]) => excludedReasons(rs).map((x) => `${x.label}${x.count}`);
	assert.deepEqual(text(FILTER.excluded.reasons), ["所在地35", "従業員数4", "設立からの年数1", "ほか1"]);
	assert.deepEqual(text([{ key: "company", count: 3 }, { key: "max_age_years", count: 2 }, { key: "min_age_years", count: 2 }]), ["設立からの年数4", "団体の種類3"]);
	assert.deepEqual(text([{ key: "npo", count: 40 }, { key: "nonprofit", count: 3 }]), ["団体の種類43"]);
	assert.deepEqual(text([{ key: "prefs", count: 0 }, { key: "company", count: 1 }, { key: "new_key", count: 9 }]), ["団体の種類1", "ほか9"]);
	assert.deepEqual(text([]), []);
});

test("条件で絞った結果の文: 件数と内訳。外れたものが無ければ内訳を出さない", () => {
	assert.deepEqual(filterText(FILTER), {
		main: "制度220件のうち、対象外の制度、費用の立て替えが必要な制度、今回の受付が終了した制度を除いた156件を候補にしました（条件に合うかまだ分からない制度5件も含みます）。",
		detail: "対象外 41件（所在地 35件、従業員数 4件、設立からの年数 1件、ほか 1件）、費用の立て替えが必要 7件、今回の受付が終了 16件",
	});
	const none = { count: 0, reasons: [] };
	assert.deepEqual(filterText({ programs: 3, candidates: 3, undecided: 0, excluded: none, advance: 0, closed: 0 }), { main: "制度3件すべてを候補にしました。", detail: null });
	assert.match(filterText({ ...FILTER, excluded: none }).main, /のうち、費用の立て替えが必要な制度と今回の受付が終了した制度を除いた/);
	assert.deepEqual(filterText({ programs: 3, candidates: 0, undecided: 0, excluded: none, advance: 0, closed: 3 }), { main: "制度3件のうち、候補になる制度はありませんでした。", detail: "今回の受付が終了 3件" });
});
