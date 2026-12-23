// 読みに行く URL の検査 (純粋関数)。http/https の公開のホスト名だけを通し、IP アドレス直書き・localhost・社内向けの名前は断る
import { LIMITS } from "../../src/shared/api.ts";

export type UrlProblem = "invalid" | "too_long" | "scheme" | "credentials" | "port" | "ip" | "local";

/** 公開のインターネットに無い名前 (RFC 6761・6762・8375 など) と、社内でよく使う名前 */
const LOCAL_SUFFIXES = ["localhost", "local", "internal", "intranet", "lan", "home", "corp", "private", "localdomain", "home.arpa", "arpa", "test", "example", "invalid", "onion"];

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

export function checkPublicUrl(input: string): { ok: true; url: URL } | { ok: false; reason: UrlProblem } {
	if (input.length > LIMITS.url) return { ok: false, reason: "too_long" };
	let url: URL;
	try {
		url = new URL(input);
	} catch {
		return { ok: false, reason: "invalid" };
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "scheme" };
	if (url.username !== "" || url.password !== "") return { ok: false, reason: "credentials" };
	// 既定のポート (80・443) は URL が空にする。それ以外のポートは断る
	if (url.port !== "") return { ok: false, reason: "port" };
	// URL は 0x7f.1 や 2130706433 のような書き方も 127.0.0.1 に直すので、直した後のホスト名で見る
	const host = url.hostname.replace(/\.$/, "");
	if (host.startsWith("[") || IPV4.test(host)) return { ok: false, reason: "ip" };
	const labels = host.split(".");
	if (labels.length < 2) return { ok: false, reason: "local" };
	if (LOCAL_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) return { ok: false, reason: "local" };
	if (!TLD.test(labels[labels.length - 1] ?? "")) return { ok: false, reason: "invalid" };
	url.hash = "";
	return { ok: true, url };
}

/** 同じホストか (www. の有無は区別する。robots.txt もホストごとに違うため) */
export const sameHost = (a: URL, b: URL): boolean => a.hostname.replace(/\.$/, "") === b.hostname.replace(/\.$/, "");
