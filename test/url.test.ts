import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPublicUrl, sameHost } from "../worker/lib/url.ts";

const reason = (u: string): string => {
	const r = checkPublicUrl(u);
	return r.ok ? "ok" : r.reason;
};

test("URL の検査: 公開のホスト名の http/https は通し、# 以降は落とす", () => {
	const r = checkPublicUrl("https://www.example-npo.jp/about/#top");
	assert.ok(r.ok);
	if (r.ok) assert.equal(r.url.toString(), "https://www.example-npo.jp/about/");
	assert.equal(reason("http://example-npo.org"), "ok");
	assert.equal(reason("https://日本語.jp/"), "ok");
	assert.equal(reason("https://example.com:443/"), "ok");
});

test("URL の検査: http/https 以外・認証情報つき・既定でないポートは断る", () => {
	assert.equal(reason("ftp://example.com/"), "scheme");
	assert.equal(reason("javascript:alert(1)"), "scheme");
	assert.equal(reason("file:///etc/passwd"), "scheme");
	assert.equal(reason("https://user:pw@example.com/"), "credentials");
	assert.equal(reason("https://example.com:8080/"), "port");
	assert.equal(reason("ただの文字"), "invalid");
	assert.equal(reason(`https://example.com/${"a".repeat(2100)}`), "too_long");
});

test("URL の検査: IP アドレスの直書きは、10 進・16 進の書き方も含めて断る", () => {
	assert.equal(reason("http://127.0.0.1/"), "ip");
	assert.equal(reason("http://169.254.169.254/latest/meta-data"), "ip");
	assert.equal(reason("http://2130706433/"), "ip");
	assert.equal(reason("http://0x7f.1/"), "ip");
	assert.equal(reason("http://[::1]/"), "ip");
	assert.equal(reason("http://[fd00::1]/"), "ip");
});

test("URL の検査: localhost・.local・社内向けの名前・ドットの無い名前は断る", () => {
	assert.equal(reason("http://localhost/"), "local");
	assert.equal(reason("http://localhost./"), "local");
	assert.equal(reason("http://api.localhost/"), "local");
	assert.equal(reason("http://printer.local/"), "local");
	assert.equal(reason("http://db.internal/"), "local");
	assert.equal(reason("http://router.home.arpa/"), "local");
	assert.equal(reason("http://intranet/"), "local");
	assert.equal(reason("http://foo.test/"), "local");
});

test("同じホスト: www の有無は別のホスト", () => {
	assert.ok(sameHost(new URL("https://a.example.jp/x"), new URL("http://a.example.jp/y")));
	assert.ok(!sameHost(new URL("https://www.example.jp/"), new URL("https://example.jp/")));
});
