import { test } from "node:test";
import assert from "node:assert/strict";
import { href } from "../src/client/router.ts";
import { sampleExitTo } from "../src/client/sampleExit.ts";

test("「自分の団体で試す」の行き先: 結果もあればおすすめの制度、情報だけなら団体の情報、どちらも無ければ入口", () => {
	const to = (profile: boolean, rank: boolean) => href(sampleExitTo({ profile, rank }));
	assert.equal(to(true, true), "/plan");
	assert.equal(to(true, false), "/profile");
	assert.equal(to(false, false), "/");
	// 結果だけが残っていても、団体の情報が無ければ入口から始める
	assert.equal(to(false, true), "/");
});
