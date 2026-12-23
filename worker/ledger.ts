// 使った額と IP ごとの回数を持つ Durable Object (SQLite)。1 つの実体 ("global") ですべての要求を順に受ける。
// IP はそのまま保存せず、日ごとの塩を付けた SHA-256 で持つ。塩と回数は、日本時間の日付が変わったら alarm で消す (その後に誰も使わなくても残らない)
import { DurableObject } from "cloudflare:workers";
import { admit, type Admission } from "./lib/pricing.ts";
import { alarmToSet, keepFrom } from "./lib/purge.ts";

export interface AdmitInput {
	/** 日本時間の日付 YYYY-MM-DD */
	day: string;
	endpoint: string;
	ip: string;
	ipLimit: number;
	estimateUsd: number;
	dailyLimitUsd: number;
}

export type AdmitResult = { ok: true; id: string } | { ok: false; error: Exclude<Admission, "ok"> };

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

export class Ledger extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		ctx.blockConcurrencyWhile(async () => {
			this.ctx.storage.sql.exec(`
				CREATE TABLE IF NOT EXISTS spend (id TEXT PRIMARY KEY, day TEXT NOT NULL, endpoint TEXT NOT NULL, reserved REAL NOT NULL, actual REAL, model TEXT, at INTEGER NOT NULL);
				CREATE INDEX IF NOT EXISTS spend_day ON spend (day);
				CREATE TABLE IF NOT EXISTS hits (day TEXT NOT NULL, endpoint TEXT NOT NULL, who TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, endpoint, who));
				CREATE TABLE IF NOT EXISTS salt (day TEXT PRIMARY KEY, value TEXT NOT NULL);
			`);
		});
	}

	/** day より前の日の塩と回数を消す */
	private purgeBefore(day: string): void {
		this.ctx.storage.sql.exec("DELETE FROM salt WHERE day < ?", day);
		this.ctx.storage.sql.exec("DELETE FROM hits WHERE day < ?", day);
	}

	/** 日付が変わったら前の日までの塩と回数を消し、まだ残っている日があれば次の予定を入れる */
	override async alarm(): Promise<void> {
		this.purgeBefore(keepFrom(Date.now()));
		const days = this.ctx.storage.sql
			.exec("SELECT day FROM salt UNION SELECT day FROM hits")
			.toArray()
			.flatMap((r) => (typeof r.day === "string" ? [r.day] : []));
		const at = alarmToSet(null, days);
		if (at !== null) await this.ctx.storage.setAlarm(at);
		console.log(JSON.stringify({ event: "ip_records_purged", daysLeft: days.length }));
	}

	/** その日の塩。無ければ作り、前の日までの塩と回数を消す (alarm が失敗し続けたときの備え) */
	private saltOf(day: string): string {
		const row = this.ctx.storage.sql.exec("SELECT value FROM salt WHERE day = ?", day).toArray()[0];
		if (row && typeof row.value === "string") return row.value;
		const value = hex(crypto.getRandomValues(new Uint8Array(32)));
		this.purgeBefore(day);
		this.ctx.storage.sql.exec("DELETE FROM spend WHERE day < date(?, '-90 days')", day);
		this.ctx.storage.sql.exec("INSERT INTO salt (day, value) VALUES (?, ?)", day, value);
		return value;
	}

	private spent(day: string): number {
		const row = this.ctx.storage.sql.exec("SELECT SUM(COALESCE(actual, reserved)) AS total FROM spend WHERE day = ?", day).toArray()[0];
		return num(row?.total);
	}

	/** 受け付けるかを決め、受け付けるなら回数を足して見込みの額を確保する */
	async admit(input: AdmitInput): Promise<AdmitResult> {
		const salt = this.saltOf(input.day);
		const who = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${input.ip}`))));
		// ここから書き終わるまで await を挟まない (回数の行と消す予定が一緒に確定し、予定の無い行が残らない)
		const at = alarmToSet(await this.ctx.storage.getAlarm(), [input.day]);
		const armed = at === null ? null : this.ctx.storage.setAlarm(at);
		const row = this.ctx.storage.sql.exec("SELECT n FROM hits WHERE day = ? AND endpoint = ? AND who = ?", input.day, input.endpoint, who).toArray()[0];
		const decision = admit({ spentUsd: this.spent(input.day), estimateUsd: input.estimateUsd, dailyLimitUsd: input.dailyLimitUsd, ipCount: num(row?.n), ipLimit: input.ipLimit });
		if (decision !== "ok") {
			await armed;
			return { ok: false, error: decision };
		}
		this.ctx.storage.sql.exec(
			"INSERT INTO hits (day, endpoint, who, n) VALUES (?, ?, ?, 1) ON CONFLICT (day, endpoint, who) DO UPDATE SET n = n + 1",
			input.day,
			input.endpoint,
			who,
		);
		const id = crypto.randomUUID();
		this.ctx.storage.sql.exec("INSERT INTO spend (id, day, endpoint, reserved, actual, model, at) VALUES (?, ?, ?, ?, NULL, NULL, ?)", id, input.day, input.endpoint, input.estimateUsd, Date.now());
		await armed;
		return { ok: true, id };
	}

	/** 終わったら実額に直す。actual=null は「分からない」で、確保した額のままにする */
	async settle(id: string, actualUsd: number | null, model: string | null): Promise<void> {
		if (actualUsd === null) this.ctx.storage.sql.exec("UPDATE spend SET model = ? WHERE id = ?", model, id);
		else this.ctx.storage.sql.exec("UPDATE spend SET actual = ?, model = ? WHERE id = ?", Math.max(0, actualUsd), model, id);
	}

	/** その日の使用額 (確保中を含む) と呼び出しの数。確認用 */
	async report(day: string): Promise<{ day: string; usd: number; calls: number; byEndpoint: { endpoint: string; usd: number; calls: number }[] }> {
		const rows = this.ctx.storage.sql.exec("SELECT endpoint, SUM(COALESCE(actual, reserved)) AS usd, COUNT(*) AS calls FROM spend WHERE day = ? GROUP BY endpoint ORDER BY endpoint", day).toArray();
		const byEndpoint = rows.map((r) => ({ endpoint: typeof r.endpoint === "string" ? r.endpoint : "", usd: num(r.usd), calls: num(r.calls) }));
		return { day, usd: byEndpoint.reduce((s, r) => s + r.usd, 0), calls: byEndpoint.reduce((s, r) => s + r.calls, 0), byEndpoint };
	}
}
