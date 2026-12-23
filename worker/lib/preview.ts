// 途中の中身: モデルの書きかけの出力から、書き終えた要素を取り出して照合し、画面に流す暫定の中身にする (純粋関数)。
// 要素 1 つで判断できる照合は、最後の照合と同じ関数を書き終えた分にかける。最後の照合は前から順に要素を見て、
// 前の要素だけで残すかを決めるので、ここで出たものは最後の結果にも残る (全体を見る照合で外れるものは中身に入れない)。
// 形は src/shared/api.ts の ReadHpPreview・RankPreview・DraftPreview、説明は docs/api.md の「途中の中身」
import { HP_FIELD_KEYS, SECTION_KEYS, type DraftPreview, type HpFieldKey, type RankPreview, type ReadHpFields, type ReadHpPreview } from "../../src/shared/api.ts";
import type { Program } from "../../src/shared/programs.ts";
import { buildSection, cutSummary, cutTitle, DraftOutputSchema, type DraftOutput, type Sources } from "./draft.ts";
import { HpOutputSchema, verifyHp, type HpOutput, type Page } from "./hp.ts";
import type { JsonProgress, Preview } from "./progress.ts";
import { RankOutputSchema, verifyPeers, verifyRank, verifySkips, type PeerGroup, type RankOutput, type Winner } from "./rank.ts";
import type { CopyCheck } from "./wording.ts";

/** 取り出した要素のうち、スキーマに合うものだけ (合わない要素は最後の解析でも通らない) */
function parsed<T>(s: JsonProgress, path: string, schema: { safeParse(x: unknown): { success: true; data: T } | { success: false } }): T[] {
	const out: T[] = [];
	for (const x of s.elements(path)) {
		const r = schema.safeParse(x);
		if (r.success) out.push(r.data);
	}
	return out;
}

// ---------- read-hp ----------

type HpProvisional = ReadHpPreview["provisional"];

export const EMPTY_HP: HpProvisional = { fields: {}, activities: [], track: [] };

/**
 * read-hp: 書き終えた項目・事業・実績を、最後の照合 (verifyHp) と同じ関数で照合する。
 * 項目は書き終えたものだけを入れる (照合で捨てた項目と、ページに無かった項目は null)。要約と使いたい費用は流さない
 */
export function hpPreview(pages: readonly Page[]): Preview<HpProvisional> {
	return {
		keep: ["fields/*", "activities/*", "track/*"],
		empty: EMPTY_HP,
		build(s) {
			const out: HpOutput = {
				fields: parsed(s, "fields/*", HpOutputSchema.shape.fields.element),
				summary: { text: "", quotes: [] },
				need: { text: "", quotes: [] },
				activities: parsed(s, "activities/*", HpOutputSchema.shape.activities.element),
				track: parsed(s, "track/*", HpOutputSchema.shape.track.element),
			};
			const v = verifyHp(out, pages);
			const written = new Set(out.fields.map((f) => f.key));
			const fields: Partial<ReadHpFields> = {};
			const put = <K extends HpFieldKey>(k: K): void => {
				fields[k] = v.fields[k];
			};
			for (const k of HP_FIELD_KEYS) if (written.has(k)) put(k);
			return { fields, activities: v.activities, track: v.track };
		},
	};
}

// ---------- rank ----------

type RankProvisional = RankPreview["provisional"];

export const EMPTY_RANK: RankProvisional = { picks: [], skips: [], peers: [] };

export interface RankPreviewInput {
	candidates: ReadonlyMap<string, Program>;
	shown: ReadonlyMap<string, readonly Winner[]>;
	peerPool: ReadonlyMap<string, PeerGroup>;
	byId: ReadonlyMap<string, Program>;
	/** 採択先の文の写しを調べる関数 (rank.ts の winnerCopyCheck) */
	copied: CopyCheck;
}

/**
 * rank: 書き終えた勧める制度・見送り・類似する団体を、最後の照合 (verifyRank・verifySkips・verifyPeers) と同じ関数で照合する。
 * 勧める制度は id と理由だけを出す (不足している情報は全体を見る照合 (決まり文句の除外) があり、類似の採択事例は結果で出す)。
 * 見送りは勧める制度を書き終えた後に書かれるので、勧める制度との重なりもここで外せる
 */
export function rankPreview(input: RankPreviewInput): Preview<RankProvisional> {
	return {
		keep: ["picks/*", "skips/*", "peers/*"],
		empty: EMPTY_RANK,
		build(s) {
			const picksOut: RankOutput["picks"] = parsed(s, "picks/*", RankOutputSchema.shape.picks.element);
			const ranked = verifyRank({ picks: picksOut }, input.candidates, input.shown, input.copied).picks;
			const skips = verifySkips(parsed(s, "skips/*", RankOutputSchema.shape.skips.element), input.candidates, new Set(ranked.map((p) => p.id)), input.copied).skips;
			const peers = verifyPeers(parsed(s, "peers/*", RankOutputSchema.shape.peers.element), input.peerPool, input.byId).peers;
			return { picks: ranked.map((p) => ({ id: p.id, reasons: p.reasons })), skips, peers };
		},
	};
}

// ---------- draft (作成) ----------

type DraftProvisional = DraftPreview["provisional"];

export const EMPTY_DRAFT: DraftProvisional = { title: null, summary: null, sections: [] };

/**
 * draft の作成: 題・サマリーと、書き終えた節 (節の key は節の最後に書かれるので、節が閉じてから出す)。
 * 節は最後の組み立て (buildSection) と同じ関数で照合し、段落の印も付ける。同じ節が 2 度あれば最初のもの (最後の組み立てと同じ)。
 * 題とサマリーの印 (headFlags) は、後に書かれる段落の固有名を使うので結果で付ける
 */
export function draftPreview(src: Sources): Preview<DraftProvisional> {
	return {
		keep: ["title", "summary", "sections/*"],
		empty: EMPTY_DRAFT,
		build(s) {
			const str = (path: string): string | null => {
				const v = s.elements(path)[0];
				return typeof v === "string" ? v : null;
			};
			const title = str("title");
			const summary = str("summary");
			const written: DraftOutput["sections"] = parsed(s, "sections/*", DraftOutputSchema.shape.sections.element);
			const sections = SECTION_KEYS.flatMap((key) => {
				const got = written.find((x) => x.key === key);
				return got ? [buildSection(key, got, src)] : [];
			});
			return { title: title === null ? null : cutTitle(title), summary: summary === null ? null : cutSummary(summary), sections };
		},
	};
}
