// このサイトについての画面に出す、制度のデータの件数と時点。programs.json から数える
import { formatDay } from "./catalog.ts";
import type { Program } from "./programs.ts";

export interface DataSummary {
	/** 書き出した日 (2026年12月22日) */
	asOf: string;
	total: number;
	/** 応募の条件の照合の状況ごとの制度の数 */
	checks: Record<Program["check"]["state"], number>;
	/** 前回の締切日をもとにした目安の締切の数 (日付のあるものだけ。日付が無い制度の締切は、画面では「未定」と出る) */
	estimated: number;
}

export function dataSummary(programs: readonly Pick<Program, "check" | "closes" | "dateBasis">[], version: string): DataSummary {
	const count = (f: (p: Pick<Program, "check" | "closes" | "dateBasis">) => boolean): number => programs.filter(f).length;
	const state = (s: Program["check"]["state"]): number => count((p) => p.check.state === s);
	return {
		asOf: formatDay(version),
		total: programs.length,
		checks: { checked: state("checked"), partial: state("partial"), unchecked: state("unchecked"), none: state("none") },
		estimated: count((p) => p.dateBasis === "見込み" && p.closes !== null),
	};
}
