// 下書きの画面の上の帯。共通の帯 (Header) の代わりに出す。
// 右端の「Word形式でダウンロード」は、下書きがあり、作っている途中でないときだけ出す。文書を作る部品は、押したときに import() で読む
import { useState } from "preact/hooks";
import { aboutDay, deadlineNote, deadlineView, jstToday } from "../../shared/catalog.ts";
import { checklist, type StoredDraft } from "../../shared/draftDoc.ts";
import { gate } from "../../shared/gate.ts";
import { orgLabel, type Profile } from "../../shared/profile.ts";
import type { Program } from "../../shared/programs.ts";
import { JobBar } from "../components/JobBar.tsx";
import { findProgram } from "../data.ts";
import { useDraft } from "../drafts.ts";
import { href } from "../router.ts";
import { saveFile } from "../saveFile.ts";
import { useProfile } from "../store.ts";

/** 締切の文。帯と Word の文書で同じものを使う */
function deadlineText(p: Program, todayIso: string): string {
	const d = deadlineView(p, todayIso, false);
	const note = deadlineNote(d);
	return `${aboutDay(d)}${note === null ? "" : `（${note}）`}`;
}

export function DraftTop({ id, creating }: { id: string; creating: boolean }) {
	const p = findProgram(id);
	const profile = useProfile();
	const saved = useDraft(profile, id);
	return (
		<header class="dr-top" data-kt-top data-kt-stage>
			<a href={p ? href({ name: "detail", id }) : "/search"}>
				<svg aria-hidden="true" width="8" height="13" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="1.8">
					<path d="M7 1 1.5 6.5 7 12" />
				</svg>
				<span class="dr-top-nm">{p ? p.name : "制度を探す"}</span>
			</a>
			<h1>応募書類</h1>
			{p && <span class="dr-top-d">締切 {deadlineText(p, jstToday(new Date()).iso)}</span>}
			<JobBar route={{ name: "draft", id }} />
			{!creating && saved.status === "ready" && <WordButton draft={saved.draft} program={p} profile={profile} />}
		</header>
	);
}

async function saveWord(draft: StoredDraft, program: Program | undefined, profile: Profile): Promise<void> {
	const { buildDocx, docxFileName, DOCX_TYPE } = await import("../../shared/docx.ts");
	const now = new Date();
	const today = jstToday(now);
	const verdict = program ? gate(profile.answers, program.terms, program.closes, today.date) : { ready: [], ask: [] };
	const org = orgLabel(profile);
	const bytes = buildDocx({
		draft,
		program: program ? { name: program.name, deadline: deadlineText(program, today.iso) } : null,
		org,
		checks: checklist(draft.notes, verdict).map((x) => x.text),
		now,
	});
	saveFile(docxFileName(program?.name ?? null, org), bytes, DOCX_TYPE);
}

function WordButton({ draft, program, profile }: { draft: StoredDraft; program: Program | undefined; profile: Profile }) {
	const [state, setState] = useState<"idle" | "making" | "failed">("idle");
	const save = () => {
		setState("making");
		saveWord(draft, program, profile).then(
			() => setState("idle"),
			() => setState("failed"),
		);
	};
	return (
		<div class="dr-word">
			<button type="button" class="btn btn2" disabled={state === "making"} onClick={save}>
				Word形式でダウンロード
			</button>
			{state === "failed" && (
				<div class="dr-word-ng" role="alert">
					<strong>Word形式のファイルを作れませんでした。</strong>
					インターネットの接続を確かめて、もう一度お試しください。それでも作れないときは、ページを再読み込みしてください。下書きは変わっていません。
				</div>
			)}
		</div>
	);
}
