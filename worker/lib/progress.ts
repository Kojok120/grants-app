// 進み具合: モデルの途中の出力 (書きかけの JSON) から「書き終えた項目の数」を数える (純粋関数)。
// 構造化出力はスキーマの項目の順に書かれるので、配列の要素や項目が閉じた数を数えれば、どこまで書いたかが分かる。
// 決めた場所の要素は、閉じたときに中身も取り出す (途中の中身を流すため。照合は worker/lib/preview.ts)
import { HP_FIELD_KEYS, SECTION_KEYS, type Progress, type SectionKey } from "../../src/shared/api.ts";

/** モデルの呼び出しの途中で届くもの (claude.ts が渡す)。thinking の中身は持たない */
export type ModelPiece = { type: "thinking" } | { type: "text_start" } | { type: "text"; delta: string };

type Frame = { kind: "obj"; key: string | null; awaitingKey: boolean } | { kind: "arr" };

// 書きかけの値の場所。配列の要素は "*"、オブジェクトの中は項目の名前 (例 "sections/*/key")
const pathOf = (stack: readonly Frame[]): string => stack.map((f) => (f.kind === "arr" ? "*" : (f.key ?? ""))).join("/");

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };
/** 取っておく文字列の長さの上限 (項目の名前と、決まった語の値だけを取っておく) */
const MAX_CAPTURE = 200;

/**
 * 書きかけの JSON を前から読む。feed は何度に分けて呼んでも、まとめて呼んだときと同じ結果になる。
 * 文字列の中の括弧・引用符・\" は数えない。\uXXXX は解かずにそのまま取っておく (取っておくのは英数字の項目名と決まった語だけ)。
 * keep に挙げた場所の値は、閉じたときにその値の文を JSON として読んで取っておく (elements で読む)
 */
export class JsonProgress {
	private readonly stack: Frame[] = [];
	private inString = false;
	private stringIsKey = false;
	private escape = false;
	private capturing = false;
	private buf = "";
	private inScalar = false;
	private readonly counts = new Map<string, number>();
	private readonly captured = new Map<string, string[]>();
	// 値の文字列を取っておく場所 (例 "sections/*/key")
	private readonly capture: ReadonlySet<string>;
	// 閉じた値の中身を取り出す場所 (例 "picks/*")
	private readonly keep: ReadonlySet<string>;
	// 読んだ文の全体 (keep があるときだけ持つ) と、今の文字の位置
	private text = "";
	private pos = 0;
	// keep の場所で書きかけの値の始まりの位置 (深さごと)
	private readonly starts = new Map<number, number>();
	private readonly kept = new Map<string, unknown[]>();
	private keptCount = 0;

	constructor(capture: ReadonlySet<string> = new Set(), keep: ReadonlySet<string> = new Set()) {
		this.capture = capture;
		this.keep = keep;
	}

	feed(chunk: string): this {
		if (this.keep.size > 0) this.text += chunk;
		for (const ch of chunk) {
			this.step(ch);
			this.pos += ch.length;
		}
		return this;
	}

	/** keep に挙げた場所で閉じた値 (書いた順)。読めなかった値は入らない */
	elements(path: string): readonly unknown[] {
		return this.kept.get(path) ?? [];
	}

	/** keep の場所で値が閉じるたびに増える (中身を作り直すかの目安) */
	get version(): number {
		return this.keptCount;
	}

	/** その場所で書き終えた値の数 (例 "picks/*" は書き終えた候補の数) */
	count(path: string): number {
		return this.counts.get(path) ?? 0;
	}

	/** その場所で書き終えた文字列の値 (capture に挙げた場所だけ) */
	values(path: string): readonly string[] {
		return this.captured.get(path) ?? [];
	}

	/** 今書いている場所 (例 ["sections", "*", "paragraphs"]) */
	open(): string[] {
		return this.stack.map((f) => (f.kind === "arr" ? "*" : (f.key ?? "")));
	}

	private top(): Frame | undefined {
		return this.stack[this.stack.length - 1];
	}

	/** 値が始まった。keep の場所なら位置を覚えておく */
	private begin(): void {
		if (this.keep.size > 0 && this.keep.has(pathOf(this.stack))) this.starts.set(this.stack.length, this.pos);
	}

	/** 値が閉じた。end はその値の文の終わり (含まない位置) */
	private done(value: string | null, end: number): void {
		this.inScalar = false;
		const path = pathOf(this.stack);
		if (path === "") return;
		this.counts.set(path, (this.counts.get(path) ?? 0) + 1);
		if (value !== null) {
			const list = this.captured.get(path);
			if (list) list.push(value);
			else this.captured.set(path, [value]);
		}
		if (this.keep.size > 0 && this.keep.has(path)) {
			const start = this.starts.get(this.stack.length);
			this.starts.delete(this.stack.length);
			if (start === undefined) return;
			let v: unknown;
			try {
				v = JSON.parse(this.text.slice(start, end));
			} catch {
				return;
			}
			const list = this.kept.get(path);
			if (list) list.push(v);
			else this.kept.set(path, [v]);
			this.keptCount++;
		}
	}

	private step(ch: string): void {
		if (this.inString) {
			if (this.escape) {
				this.escape = false;
				if (this.capturing && this.buf.length < MAX_CAPTURE) this.buf += ESCAPES[ch] ?? ch;
				return;
			}
			if (ch === "\\") {
				this.escape = true;
				return;
			}
			if (ch === '"') {
				this.inString = false;
				const top = this.top();
				if (this.stringIsKey && top?.kind === "obj") {
					top.key = this.buf;
					top.awaitingKey = false;
				} else {
					this.done(this.capturing ? this.buf : null, this.pos + 1);
				}
				this.buf = "";
				this.capturing = false;
				return;
			}
			if (this.capturing && this.buf.length < MAX_CAPTURE) this.buf += ch;
			return;
		}
		switch (ch) {
			case '"': {
				if (this.inScalar) this.done(null, this.pos);
				const top = this.top();
				this.inString = true;
				this.stringIsKey = top?.kind === "obj" && top.awaitingKey;
				if (!this.stringIsKey) this.begin();
				this.capturing = this.stringIsKey || this.capture.has(pathOf(this.stack));
				this.buf = "";
				return;
			}
			case "{":
				this.begin();
				this.stack.push({ kind: "obj", key: null, awaitingKey: true });
				return;
			case "[":
				this.begin();
				this.stack.push({ kind: "arr" });
				return;
			case "}":
			case "]":
				if (this.inScalar) this.done(null, this.pos);
				if (this.stack.length === 0) return;
				this.stack.pop();
				this.done(null, this.pos + 1);
				return;
			case ",": {
				if (this.inScalar) this.done(null, this.pos);
				const top = this.top();
				if (top?.kind === "obj") {
					top.awaitingKey = true;
					top.key = null;
				}
				return;
			}
			case ":":
				return;
			case " ":
			case "\n":
			case "\r":
			case "\t":
				if (this.inScalar) this.done(null, this.pos);
				return;
			default:
				// 数・true・false・null
				if (!this.inScalar) this.begin();
				this.inScalar = true;
		}
	}
}

/** まとめて読んだ結果 (テストと確かめ用) */
export function scanJson(text: string, capture: readonly string[] = [], keep: readonly string[] = []): JsonProgress {
	return new JsonProgress(new Set(capture), new Set(keep)).feed(text);
}

// ---------- API ごとの「書いている」段階 ----------

export type Writing = Extract<Progress, { stage: "writing" }>;

/** read-hp: 項目 (9 つ) と、要約・使いたい費用・事業・実績の 4 つ */
const HP_PARTS = ["summary", "need", "activities", "track"] as const;
export const HP_TOTAL = HP_FIELD_KEYS.length + HP_PARTS.length;
export function hpWriting(s: JsonProgress): Writing {
	const done = Math.min(s.count("fields/*"), HP_FIELD_KEYS.length) + HP_PARTS.filter((k) => s.count(k) > 0).length;
	return { stage: "writing", done, total: HP_TOTAL };
}

/** rank の picks の後に書く部分 (見送りをおすすめする制度・類似する団体) */
const RANK_PARTS = ["skips", "peers"] as const;

/** rank: 書き終えた候補の数 (多くて選ぶ数) と、その後の見送り・類似する団体の 2 つ。total は選ぶ数 + 2 */
export function rankWriting(s: JsonProgress, picks: number): Writing {
	const done = Math.min(s.count("picks/*"), picks) + RANK_PARTS.filter((k) => s.count(k) > 0).length;
	return { stage: "writing", done, total: picks + RANK_PARTS.length };
}

/** draft の作成で取っておく値: 書き終えた節の key (節の key は段落の後に書かれる) */
export const DRAFT_CAPTURE = ["sections/*/key"] as const;

/**
 * draft の作成: 書き終えた節の数 / 7 と、今書いている節。
 * 節の key は節の最後に書かれるので、今書いている節は「まだ書き終えていない節のうち決まった順で最初のもの」とみなす (モデルにはこの順で書かせている)
 */
export function draftWriting(s: JsonProgress): Writing {
	const total = SECTION_KEYS.length;
	const done = Math.min(s.count("sections/*"), total);
	const open = s.open();
	const inSection = open.length >= 3 && open[0] === "sections";
	const finished = new Set(s.values("sections/*/key"));
	const section: SectionKey | null = inSection ? (SECTION_KEYS.find((k) => !finished.has(k)) ?? null) : null;
	return { stage: "writing", done, total, section };
}

/** draft の修正: 書き終えた変更の数 (いくつ直すかは前もって分からない) */
export function reviseWriting(s: JsonProgress): Writing {
	return { stage: "writing", done: s.count("changes/*"), total: null };
}

/** モデルの途中の出力から作る暫定の中身 (worker/lib/preview.ts) */
export interface Preview<P> {
	/** 中身を取り出す要素の場所 (例 "picks/*") */
	keep: readonly string[];
	/** まだ何も書いていないときの中身 */
	empty: P;
	/** 書き終えた要素から中身を作る (要素ごとの照合をかける) */
	build(s: JsonProgress): P;
}

export interface ModelWatch<P> {
	/** モデルの途中の出力を受ける (ModelRequest.onPiece に渡す) */
	onPiece(piece: ModelPiece): void;
	/** 今の暫定の中身 (照合の段階の行に付ける) */
	provisional(): P;
}

/**
 * モデルの途中の出力を進み具合と暫定の中身にして emit に渡す。段階と中身のどちらも変わらなければ渡さない。
 * 考え始めたとき・新しい text が始まったときは数え直し、中身も空に戻す (断られて別のモデルが答え直すとき)
 */
export function watchModel<P>(emit: (p: Progress, provisional: P) => void, writing: (s: JsonProgress) => Writing, preview: Preview<P>, capture: readonly string[] = []): ModelWatch<P> {
	const captureSet = new Set(capture);
	const keepSet = new Set(preview.keep);
	const fresh = (): JsonProgress => new JsonProgress(captureSet, keepSet);
	let scan = fresh();
	// 何度目の書き直しか (中身を空に戻したことを、段階が同じでも見分ける)
	let generation = 0;
	// 中身の目印 (まだ何も取り出していなければ空)
	const mark = (): string => (scan.version === 0 ? "empty" : `${generation}:${scan.version}`);
	let built: { mark: string; value: P } = { mark: "empty", value: preview.empty };
	let last = "";
	const current = (): P => {
		const m = mark();
		if (built.mark !== m) built = { mark: m, value: scan.version === 0 ? preview.empty : preview.build(scan) };
		return built.value;
	};
	const put = (p: Progress): void => {
		const k = `${JSON.stringify(p)}|${mark()}`;
		if (k === last) return;
		last = k;
		emit(p, current());
	};
	const restart = (): void => {
		if (scan.version > 0) generation++;
		scan = fresh();
	};
	return {
		onPiece(piece) {
			if (piece.type === "thinking") {
				restart();
				put({ stage: "thinking" });
			} else if (piece.type === "text_start") {
				restart();
				put(writing(scan));
			} else put(writing(scan.feed(piece.delta)));
		},
		provisional: current,
	};
}

/**
 * モデルの途中の出力を進み具合にして emit に渡す (中身は流さない。draft の修正)。同じ内容は続けて渡さない。
 * 新しい text が始まったら数え直す (断られて別のモデルが書き直すとき)
 */
export function modelProgress(emit: (p: Progress) => void, writing: (s: JsonProgress) => Writing, capture: readonly string[] = []): (piece: ModelPiece) => void {
	return watchModel((p) => emit(p), writing, { keep: [], empty: undefined, build: () => undefined }, capture).onPiece;
}
