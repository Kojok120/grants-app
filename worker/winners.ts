// 採択先のデータ (非公開) を R2 から読む。ソースのリポには入れない。
// isolate の中で持ち、10 分ごとに etag で更新を確かめる
import { groupWinners, WinnersFileSchema, type Winner } from "./lib/rank.ts";

export const WINNERS_KEY = "winners_internal.json";
const CHECK_MS = 10 * 60_000;

export class WinnersUnavailable extends Error {
	constructor(message: string) {
		super(message);
		this.name = "WinnersUnavailable";
	}
}

let cache: { etag: string; at: number; byProgram: Map<string, Winner[]> } | null = null;

export async function loadWinners(bucket: R2Bucket): Promise<ReadonlyMap<string, readonly Winner[]>> {
	const now = Date.now();
	if (cache && now - cache.at < CHECK_MS) return cache.byProgram;
	if (cache) {
		const head = await bucket.head(WINNERS_KEY);
		if (head === null) throw new WinnersUnavailable(`R2 に ${WINNERS_KEY} が無い`);
		if (head.etag === cache.etag) {
			// 前に読んだものから変わっていない
			cache.at = now;
			return cache.byProgram;
		}
	}
	const obj = await bucket.get(WINNERS_KEY);
	if (obj === null) throw new WinnersUnavailable(`R2 に ${WINNERS_KEY} が無い`);
	const parsed = WinnersFileSchema.safeParse(await obj.json());
	if (!parsed.success) throw new WinnersUnavailable(`形が違う: ${parsed.error.issues[0]?.message ?? ""}`);
	cache = { etag: obj.etag, at: now, byProgram: groupWinners(parsed.data) };
	return cache.byProgram;
}
