import { test } from "node:test";
import assert from "node:assert/strict";
import { clarifyPayment, copiesSource, dropFinalPeriod, dropLeadingProgram, endsWithCheck, isHedged, isPolite, isTask, preferred, relativeDateWords, rewordGiven, spellPrepaid } from "../worker/lib/wording.ts";

test("作った日を前提にした言葉: 本日・明日・目前・あと◯日・今月・締切が近い などを見つける", () => {
	assert.deepEqual(relativeDateWords("締切が本日12月22日のため、すぐの対応が必要です"), ["本日"]);
	assert.deepEqual(relativeDateWords("締切は12月24日と目前で、明日には準備が必要"), ["目前", "明日"]);
	assert.deepEqual(relativeDateWords("締切まであと3日です。残り１０日"), ["あと3日", "残り10日"]);
	assert.deepEqual(relativeDateWords("締切が2027年1月15日と近く、今月中に準備します"), ["締切が2027年1月15日と近く", "今月"]);
	assert.deepEqual(relativeDateWords("締切が2027年1月31日で準備の時間があり、来年度も募集があります"), ["締切が2027年1月31日で準備の時間があ", "準備の時間", "来年度"]);
	assert.deepEqual(relativeDateWords("応募書類の当日提出準備"), ["当日"]);
});

test("作った日を前提にした言葉: 日付で書いた文・「〜のあと3か月」(後)・言葉の一部ではない語は見つけない", () => {
	assert.deepEqual(relativeDateWords("この制度は2027年1月18日が締切です"), []);
	assert.deepEqual(relativeDateWords("この制度は交付決定のあと3か月で事業を終える必要があります"), []);
	assert.deepEqual(relativeDateWords("この制度は子どもの居場所づくりを対象にしています"), []);
	assert.deepEqual(relativeDateWords("今回は見送りをおすすめします"), []);
});

test("です・ます調: 文ごとに文末を見る。体言止め・「〜できる」は外れ", () => {
	assert.ok(isPolite("この制度は子どもの居場所づくりを対象にしています。"));
	assert.ok(isPolite("この制度は後払いのため、費用の立て替えが必要です"));
	assert.ok(isPolite("この団体の活動と合います。採択例もあります。"));
	assert.ok(isPolite("採択例にNPO法人がありません（2025年度）"));
	assert.ok(!isPolite("冷蔵庫などの費用を相談したい規模。"));
	assert.ok(!isPolite("計画がある場合に検討できる"));
	assert.ok(!isPolite("この制度は合います。計画がある場合に検討できる。"));
	assert.ok(!isPolite(""));
	assert.equal(dropFinalPeriod(" 合います。 "), "合います");
	assert.equal(dropFinalPeriod("合います。採択例もあります。"), "合います。採択例もあります");
});

test("元の文の写し: 15 字以上を続けて使う・8 字以上の文がまるごと元の文にあるときだけ写しとみなす", () => {
	const src = ["精神疾患の親をもつ子どもへの長期的つながりを通したオンライン支援の構築", "こども食堂の運営"];
	assert.ok(copiesSource("精神疾患の親をもつ子どもへの長期的なつながり", src));
	assert.ok(copiesSource("こども食堂の 運営", src), "空白は無視する");
	assert.ok(!copiesSource("精神疾患の親をもつ子どもをオンラインで支える活動", src), "短い語を使うだけなら写しではない");
	assert.ok(!copiesSource("こども食堂", src), "8 字に満たない語は写しとみなさない");
});

test("支払いの時期: 何の支払いかが無ければ、制度の種類から「助成金の支払い時期」のように直す", () => {
	assert.equal(clarifyPayment("対象経費と支払時期の確認", "助成金"), "対象経費と助成金の支払い時期の確認");
	assert.equal(clarifyPayment("支払い時期", "賞"), "賞金の支払い時期");
	assert.equal(clarifyPayment("補助金の支払い時期", "補助金"), "補助金の支払い時期", "すでに書いてあれば直さない");
	assert.equal(clarifyPayment("支払時期", "伴走支援"), "支払時期", "呼び方の決まらない種類は直さない");
});

test("先払い: 何が先に支払われるかを書く。文がつながらない形は直さない", () => {
	assert.equal(spellPrepaid("先払いのため、費用の立て替えが不要です", "助成金"), "助成金が先に支払われるため、費用の立て替えが不要です");
	assert.equal(spellPrepaid("先払いで、道具の購入費に使えます", "補助金"), "補助金が先に支払われ、道具の購入費に使えます");
	assert.equal(spellPrepaid("先払いで50万円まで使えます", "助成金"), "助成金が先に支払われ、50万円まで使えます");
	assert.equal(spellPrepaid("助成金は先払いなので、立て替えずに始められます", "助成金"), "助成金が先に支払われるので、立て替えずに始められます");
	assert.equal(spellPrepaid("道具の購入費に使えます。先払いです", "助成金"), "道具の購入費に使えます。助成金が先に支払われます");
	for (const s of ["先払いではありません", "先払いの制度です", "半年分が先払いのため、安心です", "助成金が先に支払われます"]) assert.equal(spellPrepaid(s, "助成金"), s);
	assert.equal(spellPrepaid("先払いのため、安心です", "伴走支援"), "先払いのため、安心です", "呼び方の決まらない種類は直さない");
});

test("文の頭の「この制度は」を外す。「この制度の」と、文の途中のものは残す", () => {
	assert.equal(dropLeadingProgram("この制度は里山の手入れを対象にしています"), "里山の手入れを対象にしています");
	assert.equal(dropLeadingProgram("この制度の採択例にNPO法人がありません"), "この制度の採択例にNPO法人がありません");
	assert.equal(dropLeadingProgram("道具を買えるため、この制度は合います"), "道具を買えるため、この制度は合います");
});

test("言い切っていない理由: 文末の「検討できます」「考えやすいです」「考えられます」。文の途中にあるだけなら数えない", () => {
	for (const s of ["教材や道具など複数の費用を検討できます", "道具の購入も検討しやすい規模です。", "継続する費用を考えやすいです", "まとめて考えられます", "楽器の修理にも使えると考えられます"]) assert.ok(isHedged(s), s);
	for (const s of ["道具の購入費に使えます", "移住を検討できるよう支える活動が対象です", "見守りの担い手を増やすというねらいに合います", "まちの将来を考える活動が対象です"]) assert.ok(!isHedged(s), s);
});

test("見送りの理由: 「確認が必要です」で終わるものを見つける", () => {
	assert.ok(endsWithCheck("シニア中心のグループが対象で、団体の体制と合うか確認が必要です。"));
	assert.ok(endsWithCheck("対象になるかを確かめる必要があります"));
	assert.ok(!endsWithCheck("後払いのため、費用の立て替えが必要です"));
	assert.ok(!endsWithCheck("ほかの団体との共同応募が必要です"));
});

test("することの形: 動詞で終わるもの。体言止めと、です・ます調は外れ", () => {
	for (const s of ["保管場所と管理の方法を決める", "参加者数の推移をまとめる", "同意書を用意する。", "協力者を増やす", "自治体に話を聞く"]) assert.ok(isTask(s), s);
	for (const s of ["冷蔵庫の設置場所と管理方法", "継続運営の見通し", "同意書を用意します", "同意書が必要です", "住民の助け合い"]) assert.ok(!isTask(s), s);
	assert.deepEqual(preferred(["見通し", "見通しをまとめる"], isTask), ["見通しをまとめる"]);
	assert.deepEqual(preferred(["見通し", "見積書"], isTask), ["見通し", "見積書"], "1 つも合わなければ空にしない");
});

test("モデルへの入力を指す言い方を直す。団体の活動の話の「渡した」は直さない", () => {
	const as = "下書きに使った";
	assert.equal(rewordGiven("助成の対象になるかは、渡された情報では分かりません", as), "助成の対象になるかは、下書きに使った情報では分かりません");
	assert.equal(rewordGiven("渡した団体の情報と、与えられた資料が食い違います", as), "下書きに使った団体の情報と、下書きに使った資料が食い違います");
	for (const s of ["参加者に渡した資料はありますか", "家庭へ渡された情報誌", "修了証を渡した人数", "イベントで渡した資料"]) assert.equal(rewordGiven(s, as), s);
});
