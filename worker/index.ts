// API の入口。画面のファイルは静的アセットとして配り、/api/* だけここで受ける
import raw from "../src/data/programs.json";
import { ProgramsFileSchema } from "../src/shared/programs.ts";
import { handleDraft } from "./api/draft.ts";
import { handleRank } from "./api/rank.ts";
import { handleReadHp } from "./api/readHp.ts";
import { createAnthropicCaller } from "./claude.ts";
import type { Deps } from "./config.ts";
import { fail, sameOrigin } from "./http.ts";

export { Ledger } from "./ledger.ts";

// 自前で書き出したファイルでも、形が崩れていれば読み込みで止める
const deps: Deps = {
	programs: ProgramsFileSchema.parse(raw).programs,
	makeCaller: createAnthropicCaller,
	now: () => new Date(),
};

type Handler = (request: Request, env: Env, ctx: ExecutionContext, deps: Deps) => Promise<Response>;
const ROUTES: Record<string, Handler> = {
	"/api/read-hp": handleReadHp,
	"/api/rank": handleRank,
	"/api/draft": handleDraft,
};

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === "/api/health") return Response.json({ ok: true });
		const route = ROUTES[url.pathname];
		if (!route) return fail("not_found");
		if (request.method !== "POST") return fail("method_not_allowed");
		if (!sameOrigin(request)) return fail("forbidden_origin");
		return route(request, env, ctx, deps);
	},
} satisfies ExportedHandler<Env>;
