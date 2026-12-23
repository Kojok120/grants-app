// 見本の団体 (架空の「よりみち食堂ネット」) の AI の結果を、本物のモデルで作って src/data/sample.json に書き出す。
// API キーが無くても、見本の団体なら全部の画面を見られるようにするため
//
//   WINNERS_JSON=/path/to/winners_internal.json pnpm make-sample --run      (--run の代わりに MAKE_SAMPLE=1 でも動く。どちらも無ければ何もせずに止まる)
//
// - 鍵: 環境変数 ANTHROPIC_API_KEY、無ければ .dev.vars の ANTHROPIC_API_KEY (値は表示も記録もしない)
// - 採択先: WINNERS_JSON で渡す (非公開のデータで、このリポには入っていない。形は worker/lib/rank.ts の WinnersFileSchema)
// - 額の上限: SAMPLE_BUDGET_USD (既定 2)。次の呼び出しの最大の見込みを足して超えそうなら、呼ばずに止める
// - モデルの系統は cloudflare.config.ts の MODEL_READ・MODEL_RANK・MODEL_DRAFT と同じ (版は models.list の一番新しいもの)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import config from "../cloudflare.config.ts";
import { ProgramsFileSchema } from "../src/shared/programs.ts";
import { createAnthropicCaller } from "../worker/claude.ts";
import { FAMILIES } from "../worker/lib/pricing.ts";
import { groupWinners, WinnersFileSchema } from "../worker/lib/rank.ts";
import { budgetedCaller, buildSample, describeSample, PagesSchema, SampleShapeError } from "./sample/build.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(ROOT, "src/data/sample.json");

function stop(message: string, code = 1): never {
	console.error(message);
	process.exit(code);
}

if (!process.argv.includes("--run") && process.env.MAKE_SAMPLE !== "1") {
	stop("本物のモデルを呼んで src/data/sample.json を書き換えます (1 回で約 0.6 USD)。動かすときは --run を付けるか MAKE_SAMPLE=1 を渡してください", 2);
}

/** 鍵は環境変数、無ければ .dev.vars から読む。値はどこにも出さない */
function apiKey(): string {
	const fromEnv = process.env.ANTHROPIC_API_KEY?.trim();
	if (fromEnv) return fromEnv;
	const path = join(ROOT, ".dev.vars");
	if (existsSync(path)) {
		const m = /^\s*ANTHROPIC_API_KEY\s*=\s*(.*?)\s*$/m.exec(readFileSync(path, "utf8"));
		const v = (m?.[1] ?? "").replace(/^(["'])(.*)\1$/, "$2");
		if (v !== "") return v;
	}
	return stop("ANTHROPIC_API_KEY が無い (環境変数か .dev.vars に書く)");
}

const Text = z.object({ type: z.literal("text"), value: z.enum(FAMILIES) });
const env = z.object({ worker: z.object({ env: z.object({ MODEL_READ: Text, MODEL_RANK: Text, MODEL_DRAFT: Text }) }) }).parse(config).worker.env;
const families = { read: env.MODEL_READ.value, rank: env.MODEL_RANK.value, draft: env.MODEL_DRAFT.value };

const budget = Number(process.env.SAMPLE_BUDGET_USD ?? "2");
if (!Number.isFinite(budget) || budget <= 0) stop("SAMPLE_BUDGET_USD は正の数");

const winnersPath = process.env.WINNERS_JSON;
if (!winnersPath) stop("採択先のファイルの場所を WINNERS_JSON で渡してください (例: WINNERS_JSON=/path/to/winners_internal.json pnpm make-sample --run)");
if (!existsSync(winnersPath)) stop(`採択先のファイルが見つからない: ${winnersPath} (WINNERS_JSON の場所を確かめてください)`);

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const pages = PagesSchema.parse(readJson(join(ROOT, "scripts/sample/hp-pages.json")));
const programs = ProgramsFileSchema.parse(readJson(join(ROOT, "src/data/programs.json"))).programs;
const winners = groupWinners(WinnersFileSchema.parse(readJson(winnersPath)));

const metered = budgetedCaller(createAnthropicCaller(apiKey()), budget);
const now = new Date();
console.error(`見本を作ります (系統 read=${families.read} rank=${families.rank} draft=${families.draft}、上限 ${budget} USD)`);
try {
	const sample = await buildSample({ pages, programs, winners, caller: metered.caller, families, now, log: (l) => console.error(l) });
	writeFileSync(OUT, `${JSON.stringify(sample, null, 1)}\n`);
	console.log(describeSample(sample, programs, now).join("\n"));
	console.log(`書き出し: ${OUT}`);
	console.log(`使った額: ${metered.spent().toFixed(3)} USD`);
} catch (e) {
	console.error(`使った額: ${metered.spent().toFixed(3)} USD`);
	if (e instanceof SampleShapeError) {
		// 形が違うときは src/data に書き出さず、確かめられるように一時の場所に置く (採択先の名前を含むのでリポの外)
		const path = join(tmpdir(), "grants-app-sample.rejected.json");
		writeFileSync(path, JSON.stringify({ issues: e.issues, raw: e.raw }, null, 1));
		stop(`${e.message}\n書き出さなかった。結果は ${path}`);
	}
	throw e;
}
