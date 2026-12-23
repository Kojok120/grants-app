// 見本の団体。実在しない架空の団体で、どの実在の団体とも関係がない。
// 団体の情報と AI の結果 (read-hp・rank・下書き 3 件・修正の往復) は、scripts/make-sample.ts が本物のモデルで作った
// src/data/sample.json から読む。API キーが無くても、見本の団体なら全部の画面を見られる。
// 団体名は読み取ったとおり (「（架空）」は画面で付ける。src/shared/profile.ts の orgLabel)
import raw from "../data/sample.json";
import type { Profile } from "../shared/profile.ts";
import { SampleSchema, type Sample } from "../shared/sample.ts";

// 自前で書き出したファイルでも、形が崩れていれば読み込みで止める
export const SAMPLE: Sample = SampleSchema.parse(raw);

export const SAMPLE_PROFILE: Profile = { ...SAMPLE.profile, source: "sample" };
