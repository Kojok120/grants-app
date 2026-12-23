import { bindings, defineConfig, exports } from "cf/config";
// 画面 (dist/client) と API (worker/index.ts) を 1 つの Worker で配る

export default defineConfig({
	// 反映先の Cloudflare アカウント。環境変数か .env.local の CLOUDFLARE_ACCOUNT_ID で渡す (cf も同じ名前を読む)。要るのは反映のときだけで、無ければ scripts/check-publish.ts が止める
	accountId: process.env.CLOUDFLARE_ACCOUNT_ID || undefined,
	worker: {
		name: "grants-app",
		compatibilityDate: "2026-12-01",
		entrypoint: "./worker/index.ts",
		// 公開先。自分のアカウントに反映するときは、自分の持っているドメインに替えるか、この行を消す
		domains: ["grants.kojok.dev"],
		// 公開は上のドメインだけで行い、workers.dev では開けないようにする (アカウントの名前が住所に入る)
		workersDev: false,
		previewUrls: false,
		// 自前の記録 (console.log) だけを残す。呼び出しごとの自動の記録 (invocation logs) と traces には、IP (cf-connecting-ip) などの要求の情報が入りうるので止める
		observability: {
			enabled: true,
			logs: {
				enabled: true,
				invocationLogs: false,
			},
			traces: {
				enabled: false,
			},
		},
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: [
				"/api/*",
			],
		},
		env: {
			// モデルの系統 (sonnet / opus)。版は書かず、Worker が models.list から一番新しい版を選ぶ
			MODEL_READ: bindings.text("sonnet"),
			MODEL_RANK: bindings.text("sonnet"),
			MODEL_DRAFT: bindings.text("opus"),
			// 1 日 (日本時間) に使う額の上限 (USD)
			DAILY_LIMIT_USD: bindings.text("5"),
			// 手元は .dev.vars、本番は Worker の secret
			ANTHROPIC_API_KEY: bindings.secret(),
			// 採択先のデータ (非公開)。公開の設定 (r2.dev・カスタムドメイン) はしない
			PRIVATE: bindings.r2({ name: "grants-app-private" }),
		},
		exports: {
			// 使った額と IP ごとの回数
			Ledger: exports.durableObject({ storage: "sqlite" }),
		},
	},
});
