// PDF から文字を取り出す (pdf.js)。大きいので、PDF を添付したときに初めて readFile.ts が import() で読む。
// 日本語の PDF には、字の番号から文字を決める表 (cMap) が要ることがある。vite.config.ts が同じサイトの /assets/pdfjs-版/cmaps/ で配る。
// 古いブラウザでも動くように legacy の版を使う
import { getDocument, GlobalWorkerOptions, version, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerSrc from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { FILE_LIMITS, ReadError } from "../shared/fileText.ts";

GlobalWorkerOptions.workerSrc = workerSrc;

/** 中止すると、読んでいる worker ごと止める */
export async function readPdf(data: Uint8Array, signal: AbortSignal): Promise<{ text: string; emptyPages: number[] }> {
	const task = getDocument({ data, cMapUrl: `/assets/pdfjs-${version}/cmaps/`, cMapPacked: true, disableFontFace: true, disableWorkerRendering: true, verbosity: 0 });
	const stop = () => void task.destroy();
	signal.addEventListener("abort", stop);
	try {
		const doc = await task.promise;
		if (doc.numPages > FILE_LIMITS.pages) throw new ReadError("too_many_pages");
		return await readPages(doc);
	} catch (e) {
		if (e instanceof ReadError) throw e;
		const [name, message] = e instanceof Error ? [e.name, e.message] : ["", ""];
		if (name === "PasswordException") throw new ReadError("password");
		throw new ReadError(message.includes("fake worker") ? "load_failed" : "broken");
	} finally {
		signal.removeEventListener("abort", stop);
		stop();
	}
}

async function readPages(doc: PDFDocumentProxy): Promise<{ text: string; emptyPages: number[] }> {
	const pages: string[] = [];
	for (let n = 1; n <= doc.numPages; n++) {
		const page = await doc.getPage(n);
		const { items } = await page.getTextContent();
		pages.push(items.map((x) => ("str" in x ? x.str + (x.hasEOL ? "\n" : "") : "")).join(""));
		page.cleanup();
	}
	return { text: pages.join("\n"), emptyPages: pages.flatMap((p, i) => (p.trim() === "" ? [i + 1] : [])) };
}
