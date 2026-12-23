import { test } from "node:test";
import assert from "node:assert/strict";
import { createAttachments, type AttachState } from "../src/client/attachments.ts";
import { readFile, type ReadResult } from "../src/client/readFile.ts";
import { FILES_MAX, type FailureText } from "../src/shared/material.ts";

const NG: FailureText = { what: "読めない", next: "別の方法" };
/** 読み取りを手で終わらせる偽物 */
function setup() {
	const reads: { name: string; signal: AbortSignal; ok: (r: ReadResult | FailureText) => void; ng: (e: unknown) => void }[] = [];
	let state: AttachState = { items: [], failures: [] };
	const api = createAttachments(
		(file, signal) => new Promise((ok, ng) => void reads.push({ name: file.name, signal, ok, ng })),
		(s) => {
			state = s;
		},
	);
	const view = () => state.items.map((x) => `${x.name}:${x.read === null ? "読み取り中" : x.read.text}`);
	return { api, reads, view, state: () => state, id: (name: string) => state.items.find((x) => x.name === name)?.id ?? -1 };
}
const file = (name: string, body = name) => new File([body], name, { lastModified: 1 });
const text = (s: string): ReadResult => ({ text: s, emptyPages: [] });
const settle = () => new Promise((r) => setTimeout(r, 0));

test("1 つずつ順に読み、添付した順に並ぶ。読めないものは一覧に残さず理由を出し、次に添付すると理由は消える", async () => {
	const s = setup();
	s.api.add([file("a.pdf"), file("b.doc"), file("c.txt")]);
	await settle();
	assert.deepEqual([s.reads.map((r) => r.name), s.view()], [["a.pdf"], ["a.pdf:読み取り中", "b.doc:読み取り中", "c.txt:読み取り中"]]);
	s.reads[0]?.ok(text("A"));
	await settle();
	s.reads[1]?.ok(NG);
	await settle();
	s.reads[2]?.ng(new Error("chunk"));
	await settle();
	assert.deepEqual(s.view(), ["a.pdf:A"]);
	assert.deepEqual(s.state().failures.map((f) => [f.name, f.what]), [["b.doc", "読めない"], ["c.txt", "資料を読み取れませんでした。"]]);
	s.api.add([file("d.txt")]);
	assert.deepEqual(s.state().failures, []);
});

test("読んでいる途中で外すと中止し、応じなくても次へ進む。順番を待っているものは読まない。遅れて届いた中身は捨てる", async () => {
	const s = setup();
	s.api.add([file("a.pdf"), file("b.pdf"), file("c.pdf")]);
	await settle();
	s.api.remove(s.id("b.pdf"));
	s.api.remove(s.id("a.pdf"));
	assert.equal(s.reads[0]?.signal.aborted, true);
	await settle();
	assert.deepEqual(s.reads.map((r) => r.name), ["a.pdf", "c.pdf"]);
	s.reads[0]?.ok(text("遅い"));
	s.reads[1]?.ok(text("C"));
	await settle();
	assert.deepEqual(s.view(), ["c.pdf:C"]);
});

test("同じファイルは 1 つだけ。名前が同じでも中身が違えば別。数の上限を超えた分は理由を出す", async () => {
	const s = setup();
	s.api.add([file("a.txt"), file("a.txt")]);
	s.api.add([file("a.txt"), file("a.txt", "別の中身")]);
	assert.equal(s.view().length, 2);
	s.api.remove(s.id("a.txt"));
	s.api.add([file("a.txt")]);
	assert.equal(s.view().length, 2);
	s.api.add(Array.from({ length: FILES_MAX }, (_, i) => file(`${i}.txt`)));
	assert.equal(s.view().length, FILES_MAX);
	assert.deepEqual(s.state().failures.map((f) => f.name), [`${FILES_MAX - 2}.txt`, `${FILES_MAX - 1}.txt`]);
});

test("送ると空になり、中止・失敗のときは戻る。画面を離れると読み取りを止める", async () => {
	const s = setup();
	s.api.add([file("a.txt")]);
	await settle();
	s.reads[0]?.ok(text("A"));
	await settle();
	const sent = s.state().items;
	s.api.clear();
	assert.deepEqual(s.view(), []);
	s.api.restore(sent);
	assert.deepEqual(s.view(), ["a.txt:A"]);
	// 戻した後も、同じファイルは 2 度添付しない
	s.api.add([file("a.txt"), file("b.txt")]);
	await settle();
	assert.equal(s.view().length, 2);
	s.api.stop();
	assert.equal(s.reads[1]?.signal.aborted, true);
});

test("ファイルの読み取り: 文字を整えて返す。読めない形式・空・大きすぎるものは、理由と代わりの方法を返す", async () => {
	const signal = new AbortController().signal;
	const read = (f: File) => readFile(f, signal);
	assert.deepEqual(await read(file("a.txt", "一行目\r\n\r\n\r\n\r\n二行目\n")), text("一行目\n\n二行目"));
	const what = async (f: File) => {
		const r = await read(f);
		return "what" in r ? r.what : "";
	};
	assert.match(await what(file("a.xlsx")), /表計算/);
	assert.match(await what(file("a.txt", " \n")), /読み取れる文字がありません/);
	assert.match(await what(file("a.docx", "zip でない")), /壊れている/);
	const big = file("a.pdf");
	Object.defineProperty(big, "size", { value: 21 * 1024 * 1024 });
	assert.match(await what(big), /20MB/);
});
