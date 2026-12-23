// 右の欄の、添付した資料の札・「資料を添付」のボタン・読めなかった理由
import { useRef } from "preact/hooks";
import { pagesText } from "../../shared/material.ts";
import type { Attachment, AttachFailure } from "../attachments.ts";
import { Announce, Spinner } from "../components/Wait.tsx";

export const ATTACH_ID = "dr-attach";
const chars = (n: number): string => `${n.toLocaleString("ja-JP")}字`;

interface FilesProps {
	items: readonly Attachment[];
	/** 読み取り済みの資料の、使う字数と全体の字数 (items のうち読み取り済みのものの順) */
	uses: readonly { used: number; total: number }[];
	onRemove: (id: number) => void;
}

export function Files({ items, uses, onRemove }: FilesProps) {
	const reading = items.filter((x) => x.read === null).length;
	const ready = items.filter((x) => x.read !== null);
	const cut = uses.some((u) => u.used < u.total);
	return (
		<>
			<Announce text={reading > 0 ? "資料を読み取っています" : ready.length > 0 ? `資料を${ready.length}件添付しました` : ""} />
			{items.length > 0 && (
				<ul class="dr-files" aria-label="添付した資料">
					{items.map((x) => {
						const use = uses[ready.indexOf(x)];
						return (
							<li key={x.id}>
								<div>
									<div class="dr-file-nm">{x.name}</div>
									{x.read === null ? (
										<div class="dr-file-sub">
											<Spinner />
											読み取り中
										</div>
									) : (
										use && <div class="dr-file-sub">{use.used < use.total ? `全${chars(use.total)}のうち、先頭の${chars(use.used)}を使います` : chars(use.total)}</div>
									)}
									{x.read !== null && x.read.emptyPages.length > 0 && <div class="dr-file-sub">{pagesText(x.read.emptyPages)}の文字は読み取れませんでした。このページの内容も使いたいときは、必要な文を入力欄に入力してください。</div>}
								</div>
								<button
									type="button"
									class="dr-act"
									aria-label={`${x.name}を外す`}
									onClick={() => {
										onRemove(x.id);
										// 押したボタンが消えるので、焦点を近くに残す
										document.getElementById(ATTACH_ID)?.focus({ preventScroll: true });
									}}
								>
									外す
								</button>
							</li>
						);
					})}
				</ul>
			)}
			{cut && <p class="dr-files-cut">一度に送れる資料は、合わせて30,000字までです。使いたい部分が後ろにあるときは、その部分だけの資料にして添付してください。</p>}
		</>
	);
}

/** ファイルを選ぶ。読めない形式も選べるようにし、読めない理由と代わりの方法を出す */
export function AttachButton({ disabled, onPick }: { disabled: boolean; onPick: (files: File[]) => void }) {
	const input = useRef<HTMLInputElement>(null);
	return (
		<label class={disabled ? "dr-file is-off" : "dr-file"}>
			<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
				<path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />
			</svg>
			資料を添付
			<input
				id={ATTACH_ID}
				ref={input}
				type="file"
				multiple
				disabled={disabled}
				onChange={(e) => {
					onPick([...(e.currentTarget.files ?? [])]);
					// 同じファイルをもう一度選んでも受けられるようにする
					e.currentTarget.value = "";
				}}
			/>
		</label>
	);
}

export const Failures = ({ failures }: { failures: readonly AttachFailure[] }) =>
	failures.length > 0 ? (
		<div class="dr-notice" role="alert">
			<div class="dr-fails">
				{failures.map((f, i) => (
					<div key={i}>
						<strong>{f.name}</strong>
						<div>
							{f.what}
							{f.next}
						</div>
					</div>
				))}
			</div>
		</div>
	) : null;
