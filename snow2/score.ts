import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Solution, SolutionScoreResult } from "libchai-evolve";

export const 声键 = "bpmfdtnlgkhjqxzcsrwyv";
export const 形键 = "aeiou;/";
export const 韵键 = ["qwertyuiop", "asdfghjkl;", "zxcvbnm,./"].join("");
export const 基础根 = ["1", "2", "3", "4", "5"];
export const 基础根键 = "eiuoa";
export const 字根上限 = 50;
// hanzi-chai 的「韵母」把 un 还原为 uen，带两点的 u 用 v 表示。
const 强制韵母组 = [
	["o", "io", "uo"],
	["i", "er"],
	["eng", "ueng", "ng", "m"],
	["uan", "van"],
	["uen", "vn"],
];
const 按韵母查组 = new Map(
	强制韵母组.flatMap((组) => 组.map((韵) => [韵, 组] as const)),
);

export function 韵母归并组(韵: string): readonly string[] {
	return 按韵母查组.get(韵) ?? [韵];
}

export type 读音 = [number, number, number, string];
export type 字形 = {
	id: string;
	operator: string;
	parts: number[][];
	left_component?: boolean;
};
export type 部件 = { id: string; strokes: string; candidates: number[][] };
export type 数据 = {
	version: 4;
	initials: [string, string][];
	finals: string[][];
	roots: string[];
	components: 部件[];
	chars: { text: string; glyphs: 字形[]; readings: 读音[] }[];
};
export type 解 = {
	finals: number[];
	tones: number[];
	roots: (string | null)[];
};

function 索引(值: unknown, 长度: number): 值 is number {
	return typeof 值 === "number" && Number.isInteger(值) && 值 >= 0 && 值 < 长度;
}

function 名单(值: unknown): 值 is string[] {
	return (
		Array.isArray(值) &&
		值.length > 0 &&
		值.every((项) => typeof 项 === "string" && 项.length > 0) &&
		new Set(值).size === 值.length
	);
}

function 是键(值: unknown, 键域: string) {
	return typeof 值 === "string" && 值.length === 1 && 键域.includes(值);
}

export function loadData(目录: string): 数据 {
	return 读取数据(resolve(目录, "input.json"));
}

export function 读取数据(路径: string): 数据 {
	const 数据 = JSON.parse(readFileSync(路径, "utf8")) as 数据;
	if (数据?.version !== 4)
		throw Error("二拼需要版本 4 冻结输入，请重新运行 preprocess.ts");
	if (
		!Array.isArray(数据.initials) ||
		!数据.initials.every(
			(项) => Array.isArray(项) && 项.length === 2 && 是键(项[1], 声键),
		) ||
		!名单(数据.initials.map(([声]) => 声)) ||
		!Array.isArray(数据.finals) ||
		!数据.finals.every(名单) ||
		!名单(数据.finals.flat()) ||
		!名单(数据.roots) ||
		!基础根.every((根, i) => 数据.roots[i] === 根) ||
		!Array.isArray(数据.components) ||
		!数据.components.length ||
		!Array.isArray(数据.chars) ||
		!数据.chars.length
	)
		throw Error("二拼输入结构无效");
	for (const 组 of 数据.finals) {
		const 应归并 = 韵母归并组(组[0]);
		if (组.length !== 应归并.length || !应归并.every((韵) => 组.includes(韵)))
			throw Error(
				`二拼韵母归并组不符：${组.join("/")}，预期 ${应归并.join("/")}`,
			);
	}
	const 根长 = new Map(基础根.map((_, i) => [i, 1]));
	const 部件ID = new Set<string>();
	for (const 件 of 数据.components) {
		if (
			!件 ||
			typeof 件.id !== "string" ||
			!件.id ||
			部件ID.has(件.id) ||
			typeof 件.strokes !== "string" ||
			!/^[1-5]+$/.test(件.strokes) ||
			!Array.isArray(件.candidates) ||
			件.candidates.length !== 件.strokes.length
		)
			throw Error("二拼部件格式无效或 ID 重复");
		部件ID.add(件.id);
		for (const [起, 行] of 件.candidates.entries()) {
			if (
				!Array.isArray(行) ||
				行.length !== 件.strokes.length - 起 ||
				行[0] !== Number(件.strokes[起]) - 1
			)
				throw Error(`部件 ${件.id} 缺少连续区间或单笔根有误`);
			for (const [i, 根] of 行.entries()) {
				const 长 = i + 1;
				if (!索引(根, 数据.roots.length) || (根长.get(根) ?? 长) !== 长)
					throw Error(`部件 ${件.id} 的区间字根无效`);
				根长.set(根, 长);
			}
		}
	}
	if (根长.size !== 数据.roots.length) throw Error("候选集中存在无来源的字根");
	const 已见字 = new Set<string>();
	for (const 字 of 数据.chars) {
		if (
			!字 ||
			typeof 字.text !== "string" ||
			[...字.text].length !== 1 ||
			已见字.has(字.text) ||
			!Array.isArray(字.glyphs) ||
			!字.glyphs.length ||
			!Array.isArray(字.readings) ||
			!字.readings.length
		)
			throw Error("二拼汉字条目无效或重复");
		已见字.add(字.text);
		const 字形ID = new Set<string>();
		for (const 形 of 字.glyphs) {
			if (
				!形 ||
				typeof 形.id !== "string" ||
				!形.id ||
				字形ID.has(形.id) ||
				typeof 形.operator !== "string" ||
				!Array.isArray(形.parts) ||
				形.parts.length !==
					(形.operator === "⿲" ? 3 : 形.operator === "⿰" ? 2 : 1) ||
				!形.parts.every(
					(分部) =>
						Array.isArray(分部) &&
						分部.length > 0 &&
						分部.every((件) => 索引(件, 数据.components.length)),
				) ||
				(形.operator === "⿰" &&
					(typeof 形.left_component !== "boolean" ||
						(形.left_component && 形.parts[0].length !== 1)))
			)
				throw Error(`字 ${字.text} 的分部无效`);
			字形ID.add(形.id);
		}
		for (const 音 of 字.readings) {
			if (
				!Array.isArray(音) ||
				音.length !== 4 ||
				!索引(音[0], 数据.initials.length) ||
				!索引(音[1], 数据.finals.length) ||
				!索引(音[2], 5) ||
				typeof 音[3] !== "string" ||
				!音[3]
			)
				throw Error(`字 ${字.text} 的读音无效`);
		}
	}
	return 数据;
}

export function 读取解(路径: string, 数据: 数据): 解 {
	return 校验解(JSON.parse(readFileSync(路径, "utf8")), 数据);
}

function 校验解(候选: unknown, 数据: 数据): 解 {
	const 决策 = 候选 as 解;
	if (决策 && typeof 决策 === "object" && "initials" in 决策)
		throw Error("声母键位已冻结，请使用新版解文件");
	if (
		!Array.isArray(决策?.finals) ||
		决策.finals.length !== 数据.finals.length ||
		!决策.finals.every((列) => 索引(列, 10)) ||
		!Array.isArray(决策.tones) ||
		决策.tones.length !== 5 ||
		!决策.tones.every((行) => 索引(行, 3)) ||
		!Array.isArray(决策.roots) ||
		决策.roots.length !== 数据.roots.length ||
		!决策.roots.every((键) => 键 === null || 是键(键, 形键))
	)
		throw Error("二拼解的韵母、声调或字根键位无效");
	if (!基础根.every((_, i) => 决策.roots[i] === 基础根键[i]))
		throw Error("横、竖、撇、点、折须分别固定在 E、I、U、O、A");
	if (决策.roots.filter((键) => 键 !== null).length > 字根上限)
		throw Error(`二拼最多启用 ${字根上限} 个字根（含五个单笔根）`);
	return 决策;
}

// 每个后缀记住最少根数与最优第一段。同根数时保留较长的第一段。
export function 拆分部件(候选: number[][], 根键: readonly (string | null)[]) {
	const 笔数 = 候选.length;
	const 根数 = new Uint32Array(笔数 + 1);
	const 首段 = new Uint32Array(笔数);
	for (let 起 = 笔数 - 1; 起 >= 0; 起--) {
		const 行 = 候选[起];
		根数[起] = 笔数 + 1;
		for (let 长 = 行.length; 长 > 0; 长--) {
			if (根键[行[长 - 1]] === null) continue;
			const 数 = 1 + 根数[起 + 长];
			if (数 >= 根数[起]) continue;
			根数[起] = 数;
			首段[起] = 长;
			if (数 === 1) break;
		}
	}
	const 字根: number[] = [];
	for (let 起 = 0; 起 < 笔数; 起 += 首段[起]) 字根.push(候选[起][首段[起] - 1]);
	return 字根;
}

export function 取字根<T>(形: 字形, 拆分: readonly T[][]): T[] {
	const [正, 次, 末] = 形.parts;
	if (形.operator === "⿲")
		return [拆分[正[0]][0], 拆分[次[0]][0], 拆分[末[0]][0]];
	if (形.operator === "⿰") {
		const 左首 = 拆分[正[0]];
		const 右首 = 拆分[次[0]];
		if (形.left_component && 左首.length === 1) {
			const 右次 = 右首[1] ?? 拆分[次[1]]?.[0];
			return 右次 === undefined ? [左首[0], 右首[0]] : [左首[0], 右首[0], 右次];
		}
		const 左次 = 左首[1] ?? 拆分[正[1]]?.[0];
		return 左次 === undefined ? [左首[0], 右首[0]] : [左首[0], 左次, 右首[0]];
	}
	const 首件 = 拆分[正[0]];
	if (正.length === 1 && 首件.length <= 2) return 首件;
	const 次根 = 首件[1] ?? 拆分[正[1]][0];
	const 末件 = 拆分[正[正.length - 1]];
	if (正.length === 2 && 首件.length === 1 && 末件.length === 1)
		return [首件[0], 次根];
	return [首件[0], 次根, 末件[末件.length - 1]];
}

// 0 保留给空形码。以 8 为基数累积 1–7，区分一至三位形码。
export const 码空间大小 = 声键.length * 韵键.length * 512;

export function 形码号(根: readonly number[], 根键: 解["roots"]) {
	return 根.reduce((码, r) => 码 * 8 + 形键.indexOf(根键[r] as string) + 1, 0);
}

export function 音码号([声, 韵, 调]: 读音, 声母: 数据["initials"], 决策: 解) {
	return 声键.indexOf(声母[声][1]) * 30 + 10 * 决策.tones[调] + 决策.finals[韵];
}

export function 键码(编号: number) {
	const 音 = 编号 >> 9;
	let 形 = 编号 & 511;
	let 后缀 = "";
	while (形 > 0) {
		后缀 = 形键[(形 & 7) - 1] + 后缀;
		形 >>= 3;
	}
	return 声键[Math.floor(音 / 30)] + 韵键[音 % 30] + 后缀;
}

export function 分析解(数据: 数据, 决策: 解) {
	const 拆分 = 数据.components.map(({ candidates }) =>
		拆分部件(candidates, 决策.roots),
	);
	const 码组 = new Map<number, string[]>();
	const 字表 = 数据.chars.map(({ text, glyphs, readings }) => {
		const 形表 = glyphs.map((形) => {
			const roots = 取字根(形, 拆分);
			const 形号 = 形码号(roots, 决策.roots);
			return {
				id: 形.id,
				roots,
				codes: readings.map(
					(音) => (音码号(音, 数据.initials, 决策) << 9) + 形号,
				),
			};
		});
		for (const 码 of new Set(形表.flatMap((形) => 形.codes))) {
			const 组 = 码组.get(码);
			if (组) 组.push(text);
			else 码组.set(码, [text]);
		}
		return 形表;
	});
	let 选重 = 0;
	let 重码组 = 0;
	let 全码数 = 0;
	for (const 组 of 码组.values()) {
		全码数 += 组.length;
		选重 += 组.length - 1;
		重码组 += Number(组.length > 1);
	}
	return {
		拆分,
		码组,
		字表,
		结果: {
			valid: true as const,
			objective: 选重,
			metrics: {
				total_collisions: 选重,
				collision_groups: 重码组,
				character_codes: 全码数,
				characters: 数据.chars.length,
				enabled_roots: 决策.roots.filter((键) => 键 !== null).length,
			},
		},
	};
}

export function score(解: unknown, 数据: 数据) {
	try {
		return 分析解(数据, 校验解(解, 数据)).结果;
	} catch (错误) {
		return { valid: false as const, error: String(错误) };
	}
}

let 冻结数据: 数据 | undefined;

export default function evaluate(solution: Solution): SolutionScoreResult {
	冻结数据 ??= loadData(join(import.meta.dirname, "data"));
	return score(solution, 冻结数据);
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	const { values, positionals } = parseArgs({
		options: { input: { type: "string", default: "output/snow2/input.json" } },
		allowPositionals: true,
	});
	if (positionals.length !== 1)
		throw Error(
			"用法：bun snow2/score.ts <solution.json> [--input input.json]",
		);
	const 数据 = 读取数据(values.input);
	let 结果: SolutionScoreResult;
	try {
		结果 = score(JSON.parse(readFileSync(positionals[0], "utf8")), 数据);
	} catch (错误) {
		结果 = { valid: false, error: String(错误) };
	}
	console.log(JSON.stringify(结果, null, 2));
	if (!结果.valid) process.exitCode = 1;
}
