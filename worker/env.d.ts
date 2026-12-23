// Env の型は cloudflare.config.ts から作る (束縛を足したら自動で付いてくる)。
// ctx.exports.Ledger (この Worker の Durable Object) の型もここで宣言する。.cloudflare/types は生成物で git に入らないため
type __GrantsConfig = import("cf/config").UnwrapConfig<typeof import("../cloudflare.config.ts").default>;
type __GrantsWorker = import("cf/config").UnwrapConfig<__GrantsConfig["worker"]>;
type __GrantsEnv = import("cf/config").InferEnv<__GrantsWorker>;

declare namespace Cloudflare {
	interface GlobalProps {
		mainModule: typeof import("./index.ts");
		durableNamespaces: "Ledger";
	}
	interface Env extends __GrantsEnv {}
}
interface Env extends Cloudflare.Env {}
