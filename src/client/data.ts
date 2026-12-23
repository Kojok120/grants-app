import raw from "../data/programs.json";
import { ProgramsFileSchema, type Program } from "../shared/programs.ts";

// 自前で書き出したファイルでも、形が崩れていれば読み込みで止める
const file = ProgramsFileSchema.parse(raw);

export const PROGRAMS: readonly Program[] = file.programs;
export const DATA_VERSION = file.version;
const byId = new Map(PROGRAMS.map((p) => [p.id, p]));
export const findProgram = (id: string): Program | undefined => byId.get(id);
