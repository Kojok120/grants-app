import { readdirSync, readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { collectLicenses, licenseText } from "./scripts/licenses.ts";

/** 日本語などの PDF を読むときに pdf.js が使う表 (cMap) を、同じサイトの /assets/pdfjs-版/cmaps/ で配る (src/client/readPdf.ts が読む)。利用条件の LICENSE も一緒に置く */
function pdfCmaps(): Plugin {
	const pkg = new URL("./node_modules/pdfjs-dist/", import.meta.url);
	const { version } = JSON.parse(readFileSync(new URL("package.json", pkg), "utf8")) as { version: string };
	const base = `assets/pdfjs-${version}/cmaps/`;
	const names = readdirSync(new URL("cmaps/", pkg));
	const read = (name: string) => readFileSync(new URL(`cmaps/${name}`, pkg));
	return {
		name: "pdf-cmaps",
		configureServer(server) {
			server.middlewares.use(`/${base}`, (req, res, next) => {
				const name = (req.url ?? "").replace(/^\//, "").replace(/\?.*$/, "");
				if (!names.includes(name)) return next();
				res.setHeader("content-type", "application/octet-stream");
				res.end(read(name));
			});
		},
		applyToEnvironment: (env) => env.name === "client",
		generateBundle() {
			for (const name of names) this.emitFile({ type: "asset", fileName: `${base}${name}`, source: read(name) });
		},
	};
}

/** 使っているソフトウェアのライセンス文を集めて /licenses.txt で配る (このサイトについての画面からリンクする) */
function licenses(): Plugin {
	const make = () => licenseText(collectLicenses());
	return {
		name: "licenses",
		configureServer(server) {
			server.middlewares.use("/licenses.txt", (_, res) => {
				res.setHeader("content-type", "text/plain; charset=utf-8");
				res.end(make());
			});
		},
		applyToEnvironment: (env) => env.name === "client",
		generateBundle() {
			this.emitFile({ type: "asset", fileName: "licenses.txt", source: make() });
		},
	};
}

export default defineConfig({
	plugins: [preact(), pdfCmaps(), licenses(), cloudflare()],
});
