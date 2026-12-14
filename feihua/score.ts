/**
 * 冰雪飞花（feihua）纯净客观评分模块：
 * 仅负责加载只读问题数据（input.json）、核验解文件（solution.json）的全部硬约束，
 * 并从头独立重算简码、选重、码长与预算统计。
 */

import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Solution, SolutionScoreResult } from "libchai-evolve";

const 输出目录 = join(import.meta.dirname, "output");
const 默认解 = join(输出目录, "solution.json");

const A区键 = "bpmfdtnlgkhjqxzcsryw";
export const 默认声键: Record<string, string> = Object.fromEntries(
	[...A区键, "zh", "ch", "sh", "yu"].map((声) => [声, 声[0]]),
);
const 键表 = `aoeiuv;/${A区键},.`;
export const A区键码 = [...A区键].map(键号);
export const 无根 = 0xffffffff;

// 固定硬上限，不接受外部参数覆盖
export const B_GROUP_LIMIT = 50;
export const B_ROOT_LIMIT = 150;
export const COMPLEMENT_GROUP_LIMIT = 30;
export const 一级简码码长 = 2;
export const 均衡一级简码码长 = 1.5;

export type 空间项 = null | string | [string, string];
export type 英文键域 = "small" | "complement" | "full";
export type 求解字根 = {
	id: string;
	pinyin?: string;
	requires_disabled?: string;
	domain: 英文键域;
	space: 空间项[];
};
export type 求解部件 = {
	id: string;
	candidates: { strokes: string; roots: string[] }[];
	splits: string[][];
	split_priorities: number[];
	enclosed_split?: number;
	extended_splits?: (
		| { basic: number }
		| { strokes: string; root: string; rest: number[] }
	)[];
};
export type 求解来源 = ["root", string] | ["component", string, number];
export type 求解字 = {
	char: string;
	glyph: string;
	initials: string[];
	frequency: number;
	initial_counts: number[];
	whole?: string;
	sources?: 求解来源[];
};
export type 飞花输入 = {
	initial_mode: "fixed" | "free";
	axiom: "connected" | "unit";
	tie_break: "continuous-first" | "large-first" | "random";
	words: [词: string, 声母: string[], 频数: number][];
	merge_classes: { id: number; reason: string; members: string[] }[];
	etymology_strong_groups: string[][];
	zero_initial: string | null;
	same_stroke_roots: [string, string, string] | null;
	local_constraints: [string, string[]][][][];
	extended_constraints: { root: string; members: string[] }[];
	roots: 求解字根[];
	components: 求解部件[];
	chars: 求解字[];
};
type 键域 = "small" | "complement" | "full";

export function 唯一扩展首根(件: 求解部件) {
	let 首根: string | undefined;
	for (const 分 of 件.extended_splits ?? []) {
		if ("basic" in 分) continue;
		if (首根 !== undefined && 首根 !== 分.root) return undefined;
		首根 = 分.root;
	}
	return 首根;
}

type 布局 =
	| { 类别: "关闭" }
	| { 类别: "键"; 键: number }
	| { 类别: "声"; 键: number; 锚点: string }
	| { 类别: "归并"; 目标: number; 同组?: number };

interface 根数据 {
	名称: string;
	落键: 键域;
	空间: 布局[];
	固定锚键: number;
	零声锚点: number | null;
}

interface 部件数据 {
	候选起点: number;
	拆分: number[][];
	拆分优先级: number[];
	框内拆分?: number;
	扩展拆法: {
		基本: number;
		首笔位: string;
		首候: number;
		根: number;
		需停用?: number;
		余: number[];
	}[];
}

export function 最优拆分选项(件: 部件数据, 选根: number[]) {
	const 选项: number[] = [];
	let 最优 = Infinity;
	for (const [i, 分] of 件.拆分.entries()) {
		const 优先级 = 件.拆分优先级[i];
		if (优先级 > 最优) break;
		if (分.every((候) => 选根[候] !== 无根)) {
			选项.push(i);
			最优 = 优先级;
		}
	}
	// 保留当前可行的大根优先结果，只额外放行同为两根的框内拆分。
	const 框 = 件.框内拆分;
	if (
		框 !== undefined &&
		选项.length > 0 &&
		件.拆分[选项[0]].length === 2 &&
		件.拆分优先级[框] > 最优 &&
		件.拆分[框].every((候) => 选根[候] !== 无根)
	)
		选项.push(框);
	return 选项;
}

export function 可行扩展选项(
	件: 部件数据,
	基本: number,
	键: Uint8Array,
	选根: number[],
) {
	return 件.扩展拆法.flatMap((分, i) => {
		const 可用 =
			分.基本 >= 0
				? 分.基本 === 基本
				: 键[分.根] !== 0 &&
					!是小集合(键[分.根]) &&
					(分.需停用 === undefined || 键[分.需停用] === 0) &&
					分.余.every((h) => 选根[h] !== 无根);
		return 可用 ? [i] : [];
	});
}

export function 取扩展首根(分: 部件数据["扩展拆法"][number], 选根: number[]) {
	return 分.基本 >= 0 ? 选根[分.首候] : 分.根;
}

type 来源 =
	| { 类别: "空" }
	| { 类别: "根"; 根: number }
	| { 类别: "部件"; 部件: number; 偏移: number };

interface 字数据 {
	字序号: number;
	字形根: number;
	声: number;
	同字声键: number;
	有零声母: boolean;
	声母占比: number;
	零声母占比: number;
	字频: number;
	频序权重: number;
	来源: [来源, 来源, 来源];
	整字: number | null;
}

interface 冲突索引 {
	起点: number[];
	掩码: Array<Array<[number, bigint]>>;
	字数: number;
}

export interface FeihuaData {
	冻结: 飞花输入;
	声键: Record<string, string>;
	输入: 飞花输入;
	词: 词数据[];
	总词频: number;
	零声母: number | null;
	同笔主根: [number, number, number] | null;
	根: 根数据[];
	键名声: number[];
	成字根: Set<number>;
	字源类: Set<number>;
	字源强目标: number[];
	字源强组: number[][];
	归并顺序: number[];
	候选: number[][];
	部件: 部件数据[];
	字: 字数据[];
	冲突: 冲突索引;
	扩展约束: number[][];
}

export interface FeihuaDecision {
	简码重码权重: number;
	安排: number[];
	拆分: number[];
	选根: number[];
	键名根: number[];
	扩展拆分: number[];
}

export interface FeihuaAnalysis {
	决策: FeihuaDecision;
	键名组: number[][];
	直取根: Set<number>;
	键: (string | null)[];
	实际选重数: number;
	全码选重数: number;
	单字重码率: number;
	单字指数重码率: number;
	词重码率: number;
	混合重码率: number;
	均衡平均码长: number;
	平均码长: number;
	小集合组数: number;
	小集合根数: number;
	补集合例外组数: number;
	码表行: Array<[number, string]>;
	简码行: Array<[number, string, string]>;
}

export function 取声母比例(频数: readonly number[]) {
	const 总频数 = 频数.reduce((总, 频) => 总 + 频, 0);
	return 频数.map((频) => (总频数 === 0 ? 1 / 频数.length : 频 / 总频数));
}

export function 取条目权重(数据: FeihuaData, 零声键: number) {
	const 字频 = new Float64Array(数据.字.length);
	const 频序权重 = new Float64Array(数据.字.length);
	for (const [i, 字] of 数据.字.entries()) {
		const 合并零声母 = 字.有零声母 && (字.同字声键 & (1 << 零声键)) !== 0;
		if (合并零声母 && 字.声 === 0) continue;
		const 占比 =
			字.声母占比 + (合并零声母 && 字.声 === 零声键 ? 字.零声母占比 : 0);
		字频[i] = 字.字频 * 占比;
		频序权重[i] = 字.频序权重 * 占比;
	}
	return { 字频, 频序权重 };
}

export function 混合重码率(单字指数率: number, 词率: number) {
	return 单字指数率 + 0.1 * 词率;
}

// 词中的声母由读音冻结。第二、四码需要的形键引用任一始终有效的同字条目。
interface 词数据 {
	底码: number;
	零声位: number;
	第二码来源: number;
	第四码来源: number;
	频数: number;
}

function 索引词库(输入: 飞花输入, 字列表: 字数据[]) {
	if (!Array.isArray(输入.words) || !输入.words.length)
		throw Error("缺少冻结词库 words，请用当前 preprocess.ts 重新生成输入");
	const 条目 = new Map<string, number>();
	for (const [i, 字] of 字列表.entries()) {
		if (字.声 || !字.同字声键) 条目.set(输入.chars[字.字序号].char, i);
	}
	const 词 = 输入.words.map(([词, 声母, 频数]) => {
		const 字 = [...词].map((字) => {
			const i = 条目.get(字);
			if (i === undefined) throw Error(`冻结词条含字集外汉字：${词}`);
			return i;
		});
		if (
			字.length < 2 ||
			声母.length !== Math.min(字.length, 4) ||
			!Number.isFinite(频数) ||
			频数 < 0
		)
			throw Error(`冻结词条无效：${词}`);
		let 底码 = 0;
		let 零声位 = 0;
		for (let i = 0; i < 声母.length; i++) {
			const 位 = 1 << (5 * i * (字.length === 2 ? 2 : 1));
			const 声 = 声母[i];
			if (声 === "0" && 输入.zero_initial !== null) 零声位 |= 位;
			else if (A区键.includes(声)) 底码 |= 位 * 键号(声);
			else throw Error(`冻结词条声母无效：${词} ${声}`);
		}
		return {
			底码,
			零声位,
			频数,
			第二码来源: 字.length === 2 ? 字[0] : -1,
			第四码来源: 字.length <= 3 ? 字[字.length - 1] : -1,
		};
	});
	词.sort((甲, 乙) => 乙.频数 - 甲.频数);
	const 总词频 = 词.reduce((和, 项) => 和 + 项.频数, 0);
	if (!Number.isFinite(总词频) || 总词频 <= 0)
		throw Error("词频总和必须为有限正数");
	return { 词, 总词频 };
}

export function 拼词码(词: 词数据, 全码: Uint32Array, 零声键: number) {
	let 码 = 词.底码 | (词.零声位 * 零声键);
	if (词.第二码来源 >= 0) 码 |= 全码[词.第二码来源] & (31 << 5);
	if (词.第四码来源 >= 0) 码 |= (全码[词.第四码来源] & (31 << 5)) << 10;
	return 码;
}

export function 拼全码(声: number, 形: number) {
	let 码 = 声;
	let 偏移 = 5;
	for (; 形 !== 0; 形 >>>= 5) {
		const 键 = 形 & 31;
		if (键 === 0) continue;
		码 |= 键 << 偏移;
		偏移 += 5;
	}
	return 码;
}

export function 码长(码: number) {
	return Math.ceil((32 - Math.clz32(码)) / 5);
}

function 码字符串(码: number) {
	let 文本 = "";
	for (; 码 !== 0; 码 >>>= 5) 文本 += 键表[(码 & 31) - 1];
	return 文本;
}

export function 是小集合(键: number): boolean {
	return 键 >= 1 && 键 <= 8;
}

export function 是字源归并边(
	数据: FeihuaData,
	r: number,
	项: 布局,
): 项 is Extract<布局, { 类别: "归并" }> {
	if (项.类别 !== "归并" || 项.目标 === 数据.零声母) return false;
	return 项.同组 !== undefined
		? 数据.字源类.has(项.同组)
		: 数据.字源强目标[r] === 项.目标;
}

export function 取键名终点(
	数据: FeihuaData,
	安排: number[],
	r: number,
): number {
	const { 零声母 } = 数据;
	if (r === 零声母) return 无根;
	let 当前 = r;
	for (let 步 = 0; 步 <= 数据.根.length; 步++) {
		const 项 = 数据.根[当前].空间[安排[当前]];
		if (!项) return 无根;
		if (项.类别 === "声" && 项.锚点.startsWith("声-")) return 当前;
		if (项.类别 === "归并" && 项.目标 === 零声母) return 当前;
		if (!是字源归并边(数据, 当前, 项)) return 无根;
		当前 = 项.目标;
	}
	return 无根;
}

export function 取键名组(
	数据: FeihuaData,
	安排: number[],
	键: Uint8Array,
	零声键: number,
	r: number,
): number[] | null {
	const { 零声母 } = 数据;
	const 位 = 键[r];
	if (r === 零声母 || (数据.键名声[r] || 零声键) !== 位) return null;
	if (位 < A区键码[0] || 位 > A区键码[A区键码.length - 1]) return null;
	const 终点 = 取键名终点(数据, 安排, r);
	if (终点 === 无根) return null;
	const 组 = [r];
	for (let u = 0; u < 键.length; u++) {
		if (u === r || 键[u] !== 位) continue;
		if (取键名终点(数据, 安排, u) !== 终点) continue;
		if (数据.成字根.has(u)) return null;
		组.push(u);
	}
	return 组;
}

export function 字源强组合法(组: number[], 键: Uint8Array): boolean {
	let 小键 = 0;
	let 补键 = 0;
	for (const r of 组) {
		const k = 键[r];
		if (!k) continue;
		if (是小集合(k)) {
			if (小键 && 小键 !== k) return false;
			小键 = k;
		} else {
			if (补键 && 补键 !== k) return false;
			补键 = k;
		}
	}
	return true;
}

export function 取键名键(
	数据: FeihuaData,
	安排: number[],
	键: Uint8Array,
	零声键: number,
	r: number,
) {
	return 取键名组(数据, 安排, 键, 零声键, r) ? 键[r] : 0;
}

export function 是无理根(
	数据: FeihuaData,
	安排: number[],
	键: Uint8Array,
	r: number,
) {
	if (!键[r] || 是小集合(键[r])) return false;
	while (r !== 数据.零声母) {
		const 项 = 数据.根[r].空间[安排[r]];
		if (项.类别 !== "归并") return 项.类别 === "键";
		r = 项.目标;
	}
	return false;
}

export function 键域包含(域: 键域, 键: number): boolean {
	if (键 === 0) return false;
	if (域 === "small") return 是小集合(键);
	if (域 === "complement") return !是小集合(键);
	return true;
}

export function 键号(键: string): number {
	if (键.length !== 1) throw Error(`键必须是一个 ASCII 字符：${键}`);
	const 位 = 键表.indexOf(键);
	if (位 < 0) throw Error(`未知键：${键}`);
	return 位 + 1;
}

function 是对象(值: unknown): 值 is Record<string, unknown> {
	return typeof 值 === "object" && 值 !== null && !Array.isArray(值);
}

export function 取根键(
	根: 根数据,
	安排索引: number,
	键位: Uint8Array,
): number | null {
	const 项 = 根.空间[安排索引];
	if (!项) return null;
	if (项.类别 === "关闭") return 0;
	if (
		项.类别 === "键" &&
		((根.固定锚键 & (1 << 项.键)) !== 0 ||
			(根.零声锚点 !== null && 项.键 === 键位[根.零声锚点]))
	)
		return null;
	const 键 = 项.类别 === "归并" ? 键位[项.目标] : 项.键;
	return 键域包含(根.落键, 键) ? 键 : null;
}

/** 当前分组中先解析提供安排的代表，再解析普通成员和强类附形。 */
export function 分组顺位(data: FeihuaData, 安排: number[], r: number) {
	if (r === data.零声母) return 0;
	const 项 = data.根[r].空间[安排[r]];
	if (项?.类别 !== "归并" || 项.目标 === data.零声母) return 1;
	return 项.同组 !== undefined ? 2 : 3;
}
export function 代表有效(data: FeihuaData, 安排: number[], r: number) {
	const 项 = data.根[r].空间[安排[r]];
	if (项?.类别 !== "归并" || 项.同组 === undefined) return true;
	const 代表 = data.根[项.目标].空间[安排[项.目标]];
	return (
		代表 &&
		代表.类别 !== "关闭" &&
		(代表.类别 !== "归并" || 代表.目标 === data.零声母)
	);
}

function 构建冲突索引(拆分计数: number[], 类表: number[][][]): 冲突索引 {
	const 起点: number[] = [];
	const 所属: number[] = [];
	for (let 件 = 0; 件 < 拆分计数.length; 件++) {
		起点.push(所属.length);
		for (let k = 0; k < 拆分计数[件]; k++) 所属.push(件);
	}
	const 总数 = 所属.length;
	const 字数 = Math.ceil(总数 / 64);
	const 矩阵: BigUint64Array[] = Array.from(
		{ length: 总数 },
		() => new BigUint64Array(字数),
	);
	for (const 类 of 类表) {
		for (let i = 0; i < 类.length; i++) {
			const 异组 = new BigUint64Array(字数);
			for (let j = 0; j < 类.length; j++) {
				if (j === i) continue;
				for (const 号 of 类[j]) {
					if (号 < 0 || 号 >= 总数) throw Error("局部约束的拆分编号越界");
					异组[号 >> 6] |= 1n << BigInt(号 & 63);
				}
			}
			for (const 号 of 类[i]) {
				if (号 < 0 || 号 >= 总数) throw Error("局部约束的拆分编号越界");
				const 行 = 矩阵[号];
				for (let b = 0; b < 字数; b++) 行[b] |= 异组[b];
			}
		}
	}
	for (let 号 = 0; 号 < 总数; 号++) {
		const 件 = 所属[号];
		const 尾 = 件 + 1 < 起点.length ? 起点[件 + 1] : 总数;
		const 行 = 矩阵[号];
		for (let 同件 = 起点[件]; 同件 < 尾; 同件++) {
			行[同件 >> 6] &= ~(1n << BigInt(同件 & 63));
		}
	}
	const 掩码: Array<Array<[number, bigint]>> = 矩阵.map((行) => {
		const 稀疏: Array<[number, bigint]> = [];
		for (let b = 0; b < 字数; b++) {
			if (行[b] !== 0n) 稀疏.push([b, 行[b]]);
		}
		return 稀疏;
	});
	return { 起点, 掩码, 字数 };
}

export function 冲突相容(
	冲突: 冲突索引,
	号: number,
	已选: BigUint64Array,
): boolean {
	for (const [块, 位] of 冲突.掩码[号]) {
		if ((已选[块] & 位) !== 0n) return false;
	}
	return true;
}

type 索引输入 = {
	归并顺序: number[];
	merge_classes: { id: number; reason: string; members: number[] }[];
	etymology_strong_groups: number[][];
	zero_initial: number | null;
	same_stroke_roots: [number, number, number] | null;
	local_constraints: number[][][];
	extended_constraints: number[][];
	roots: Array<{
		name: string;
		domain: 键域;
		space: Array<null | string | number | [string, string]>;
	}>;
	components: Array<{
		candidates: number[][];
		splits: number[][];
		split_priorities: number[];
	}>;
	chars: Array<{
		initials: string[];
		frequency: number;
		whole?: number;
		sources?: Array<["root", number] | ["component", number, number]>;
	}>;
};

function 编号表(名称: string[]) {
	const 表 = new Map(名称.map((名, i) => [名, i]));
	if (表.size !== 名称.length) throw Error("输入含重复 ID 或候选笔位");
	return (名: string) => {
		const i = 表.get(名);
		if (i === undefined) throw Error(`未知引用：${名}`);
		return i;
	};
}

// 求解与评分使用紧凑索引。冻结文件保留稳定的字形 ID 和部件内笔位。
function 索引化输入(
	输入: 飞花输入,
	冻结: 飞花输入,
	声键: Record<string, string>,
): 索引输入 {
	const 字根表 = new Map(输入.roots.map((根) => [根.id, 根]));
	const 整件根 = new Map<string, string>();
	for (const 件 of 输入.components) {
		const 单根 = 件.splits.find((分) => 分.length === 1);
		if (!单根) continue;
		const 候选 = 件.candidates.find((项) => 项.strokes === 单根[0]);
		if (候选) 整件根.set(件.id, 候选.roots[0]);
	}
	const 成字部件 = new Map(
		冻结.chars
			.filter((c) => c.whole === c.glyph)
			.map((c) => [`成字-${c.glyph}-${c.char}`, c]),
	);
	for (const { id, space, pinyin, domain, requires_disabled } of 输入.roots) {
		const 成字 = 成字部件.get(id);
		if (成字) {
			const 布局根 = 字根表.has(成字.glyph)
				? 成字.glyph
				: 整件根.get(成字.glyph);
			if (布局根 !== undefined && !字根表.get(布局根)?.space.includes(null))
				throw Error(`成字部件 ${id} 已定义为必要字根`);
			if (requires_disabled !== 布局根)
				throw Error(`成字部件 ${id} 的可选字根停用条件无效`);
			const [项] = space;
			const 声母 = Array.isArray(项) ? 项[0].slice(2) : "0";
			const 固定声键 = Array.isArray(项)
				? 项[0] === `声-${声母}` &&
					(声母 === "0" ? 输入.zero_initial === null : 项[1] === 声键[声母])
				: 项 !== null && 项 === 输入.zero_initial;
			if (
				typeof pinyin !== "string" ||
				!pinyin.trim() ||
				domain !== "complement" ||
				space.length !== 1 ||
				!固定声键 ||
				!成字.initials.includes(声母)
			)
				throw Error(`成字部件 ${id} 的读音锚点无效`);
		} else if (
			requires_disabled !== undefined ||
			typeof id !== "string" ||
			!/^(?:[0-9a-f]{5}|[1-5]|声-0)$/.test(id)
		)
			throw Error(`无效字根 ID：${id}`);
		for (const 项 of space)
			if (
				项 !== null &&
				typeof 项 !== "string" &&
				!(
					Array.isArray(项) &&
					项.length === 2 &&
					项.every((v) => typeof v === "string")
				)
			)
				throw Error(`无效的基础安排：${id}`);
	}
	for (const 件 of 输入.components) {
		if (typeof 件.id !== "string" || !/^[0-9a-f]{5}$/.test(件.id))
			throw Error(`无效部件 ID：${件.id}`);
		for (const { strokes } of 件.candidates)
			if (
				typeof strokes !== "string" ||
				!/^[1-9]\d*(?:,[1-9]\d*)*$/.test(strokes)
			)
				throw Error(`无效候选笔位：${件.id} / ${strokes}`);
	}
	const 根号 = 编号表(输入.roots.map((r) => r.id));
	const 件号 = 编号表(输入.components.map((c) => c.id));
	const roots = 输入.roots.map(({ id, domain, space }) => ({
		name: /^[0-9a-f]{5}$/.test(id) ? `字形-${id}` : id,
		domain,
		space: space.map((v) =>
			typeof v === "string" && !(v.length === 1 && 键表.includes(v))
				? 根号(v)
				: v,
		),
	}));
	const zero_initial =
		输入.zero_initial === null ? null : 根号(输入.zero_initial);
	const 归并顺序: number[] = [];
	const 状态 = new Uint8Array(roots.length);
	const 访问 = (r: number) => {
		if (状态[r] === 2) return;
		if (状态[r] === 1) throw Error(`基础归并成环：${roots[r].name}`);
		状态[r] = 1;
		for (const v of roots[r].space) if (typeof v === "number") 访问(v);
		状态[r] = 2;
		归并顺序.push(r);
	};
	if (zero_initial !== null) 访问(zero_initial);
	for (let r = 0; r < roots.length; r++)
		if (
			!roots[r].space.some((v) => typeof v === "number" && v !== zero_initial)
		)
			访问(r);
	for (let r = 0; r < roots.length; r++) 访问(r);
	const 起点: number[] = [];
	let 总数 = 0;
	const components = 输入.components.map(
		({ candidates, splits, split_priorities }) => {
			const 候号 = 编号表(candidates.map((h) => h.strokes));
			起点.push(总数);
			总数 += splits.length;
			return {
				candidates: candidates.map((h) => h.roots.map(根号)),
				splits: splits.map((s) => s.map(候号)),
				split_priorities,
			};
		},
	);
	const 拆分号 = 输入.components.map((件) =>
		编号表(件.splits.map((s) => JSON.stringify(s))),
	);
	const 已分组 = new Set<string>();
	return {
		merge_classes: 输入.merge_classes.map(({ id, reason, members }) => ({
			id,
			reason,
			members: members.map(根号),
		})),
		etymology_strong_groups: 输入.etymology_strong_groups.map((组) =>
			组.map(根号),
		),
		归并顺序,
		zero_initial,
		same_stroke_roots: 输入.same_stroke_roots
			? [
					根号(输入.same_stroke_roots[0]),
					根号(输入.same_stroke_roots[1]),
					根号(输入.same_stroke_roots[2]),
				]
			: null,
		roots,
		components,
		local_constraints: 输入.local_constraints.map((c) =>
			c.map((g) =>
				g.map(([id, 分]) => {
					const i = 件号(id);
					return 起点[i] + 拆分号[i](JSON.stringify(分));
				}),
			),
		),
		extended_constraints: 输入.extended_constraints.map(({ root, members }) => {
			根号(root);
			if (members.length < 2) throw Error(`扩展约束 ${root} 缺少成员`);
			return members.map((id) => {
				const i = 件号(id);
				if (已分组.has(id) || 唯一扩展首根(输入.components[i]) !== root)
					throw Error(`部件 ${id} 重复分组或唯一扩展首根与 ${root} 不符`);
				已分组.add(id);
				return i;
			});
		}),
		chars: 输入.chars.map(({ initials, frequency, whole, sources }) => ({
			initials,
			frequency,
			...(whole !== undefined ? { whole: 件号(whole) } : {}),
			...(sources
				? {
						sources: sources.map(
							(v): ["root", number] | ["component", number, number] =>
								v[0] === "root"
									? ["root", 根号(v[1])]
									: ["component", 件号(v[1]), v[2]],
						),
					}
				: {}),
		})),
	};
}

function 索引扩展拆法(
	件: 求解部件,
	起点: number,
	根号: ReadonlyMap<string, number>,
	停用条件: ReadonlyMap<number, number>,
	基本拆分: number[][],
): 部件数据["扩展拆法"] {
	const 笔位 = 件.candidates.map(({ strokes }) =>
		strokes.split(",").map(Number),
	);
	const 笔数 = Math.max(...笔位.flat());
	return (件.extended_splits ?? []).map((项) => {
		if ("basic" in 项) {
			const 分 = 基本拆分[项.basic];
			if (!Number.isInteger(项.basic) || !分)
				throw Error(`部件 ${件.id} 的基本拆分引用无效`);
			const [首, ...余] = 分;
			return {
				基本: 项.basic,
				首候: 起点 + 首,
				首笔位: 件.candidates[首].strokes,
				根: 无根,
				余: 余.map((h) => 起点 + h),
			};
		}
		const 根 = 根号.get(项.root);
		if (根 === undefined) throw Error(`未知扩展字根：${项.root}`);
		const 覆盖 = 项.strokes.split(",").map(Number);
		let 前首笔 = 0;
		for (const h of 项.rest) {
			if (!Number.isInteger(h) || !笔位[h] || 笔位[h][0] <= 前首笔)
				throw Error(`部件 ${件.id} 的余笔候选无效`);
			覆盖.push(...笔位[h]);
			前首笔 = 笔位[h][0];
		}
		if (
			!项.rest.length ||
			覆盖.length !== 笔数 ||
			覆盖.sort((a, b) => a - b).some((p, i) => p !== i + 1)
		)
			throw Error(`部件 ${件.id} 的扩展拆分未合法覆盖所有笔画`);
		return {
			基本: -1,
			首候: -1,
			首笔位: 项.strokes,
			根,
			需停用: 停用条件.get(根),
			余: 项.rest.map((h) => 起点 + h),
		};
	});
}

/** 加载冻结输入（可传 input.json 路径或包含 input.json 的目录路径） */
export function loadData(inputPathOrDir: string): FeihuaData {
	const 路径 = statSync(inputPathOrDir).isDirectory()
		? join(inputPathOrDir, "input.json")
		: inputPathOrDir;
	const 输入: 飞花输入 = JSON.parse(readFileSync(路径, "utf8"));
	if (!是对象(输入) || Object.hasOwn(输入, "version"))
		throw Error("请用当前预处理程序生成无版本号的飞花输入");
	return 按声键加载(输入, 默认声键);
}

// 先按实际首键合计非零声母。零声母在退火过程中仍可换键，沿用增量去重。
export function 按声键加载(
	冻结: 飞花输入,
	声键: Record<string, string>,
): FeihuaData {
	if (冻结.initial_mode !== "fixed" && 冻结.initial_mode !== "free")
		throw Error("未知声母模式");
	if (
		!["unit", "connected"].includes(冻结.axiom) ||
		!["continuous-first", "large-first", "random"].includes(冻结.tie_break)
	)
		throw Error("缺少或无效的拆分规则，请重新预处理");
	if (
		!是对象(声键) ||
		Object.keys(声键).length !== Object.keys(默认声键).length ||
		Object.keys(默认声键).some((声) => {
			const 键 = 声键[声];
			return (
				typeof 键 !== "string" ||
				键.length !== 1 ||
				!A区键.includes(键) ||
				(冻结.initial_mode !== "free" && 键 !== 默认声键[声])
			);
		})
	)
		throw Error("initial_keys 中的非零声母须完整且符合声母模式和 A 区键域");
	const 取键 = (声: string) => {
		if (声 === "0") return 声;
		if (!Object.hasOwn(声键, 声)) throw Error(`未知声母：${声}`);
		return 声键[声];
	};
	const 输入: 飞花输入 = {
		...冻结,
		roots: 冻结.roots.map((根) => ({
			...根,
			space: 根.space.map(
				(项): 空间项 =>
					Array.isArray(项) ? [项[0], 取键(项[0].slice(2))] : 项,
			),
		})),
		words: 冻结.words.map(([词, 声, 频]) => [词, 声.map(取键), 频]),
		chars: 冻结.chars.map((字) => {
			const { initials, initial_counts } = 字;
			if (
				new Set(initials).size !== initials.length ||
				!Array.isArray(initial_counts) ||
				initial_counts.length !== initials.length ||
				initial_counts.some((x) => !Number.isFinite(x) || x < 0) ||
				!Number.isFinite(initial_counts.reduce((和, 频) => 和 + 频, 0))
			)
				throw Error(`声母或频数无效：${字.char}`);
			const 合计 = new Map<string, number>();
			for (const [i, 声] of initials.entries()) {
				const 键 = 取键(声);
				合计.set(键, (合计.get(键) ?? 0) + initial_counts[i]);
			}
			return {
				...字,
				initials: [...合计.keys()],
				initial_counts: [...合计.values()],
			};
		}),
	};
	const 原始 = 索引化输入(输入, 冻结, 声键);
	const 是索引 = (i: number, 长度: number) =>
		Number.isInteger(i) && i >= 0 && i < 长度;
	if (!原始.roots.length) throw Error("字根列表为空");

	const 根列表: 根数据[] = 原始.roots.map((项) => {
		if (
			!项.space.length ||
			!["small", "complement", "full"].includes(项.domain)
		) {
			throw Error(`字根决策空间或键域无效：${项.name}`);
		}
		const 空间: 布局[] = 项.space.map((值) => {
			if (值 === null) return { 类别: "关闭" };
			if (typeof 值 === "string") {
				const 键 = 键号(值);
				if (!键域包含(项.domain, 键))
					throw Error(`字根直接落键超出键域：${项.name}`);
				return { 类别: "键", 键 };
			}
			if (typeof 值 === "number") return { 类别: "归并", 目标: 值 };
			if (Array.isArray(值) && 值.length === 2) {
				const 键 = 键号(值[1]);
				if (是小集合(键)) throw Error(`声母锚点不能位于 B：${值[0]}`);
				return { 类别: "声", 键, 锚点: 值[0] };
			}
			throw Error(`不支持的字根空间项：${项.name}`);
		});
		let 固定锚键 = 0;
		let 零声锚点: number | null = null;
		for (const 安排 of 空间) {
			if (安排.类别 === "声" && 安排.锚点.startsWith("声-"))
				固定锚键 |= 1 << 安排.键;
			if (安排.类别 === "归并" && 安排.目标 === 原始.zero_initial)
				零声锚点 = 安排.目标;
		}
		return { 名称: 项.name, 落键: 项.domain, 空间, 固定锚键, 零声锚点 };
	});

	const 强归并目标 = 原始.roots.map(({ space }, r) => {
		const 启用 = space.filter((v) => v !== null);
		const [t] = 启用;
		return 启用.length === 1 && typeof t === "number" && t !== 原始.zero_initial
			? t
			: r;
	});
	const 字源类 = new Set<number>();
	const 字源强目标 = 根列表.map(() => -1);
	const 归并编号 = new Set<number>();
	for (const { id: 类号, reason, members } of 原始.merge_classes) {
		if (!Number.isSafeInteger(类号) || 类号 < 0 || 归并编号.has(类号))
			throw Error(`归并记录 ID 无效或重复：${类号}`);
		归并编号.add(类号);
		if (
			members.some(
				(r) => !是索引(r, 根列表.length) || r === 原始.zero_initial,
			) ||
			members.length < 2 ||
			new Set(members).size !== members.length
		)
			throw Error("无效归并成员");
		if (
			!["认同", "字源", "同笔重复", "整体轮廓一致", "笔画按类一致"].includes(
				reason,
			)
		)
			throw Error("归并类原因缺失或成员重复");
		if (reason === "字源") {
			字源类.add(类号);
			const 成员集 = new Set(members);
			for (const r of members) {
				const t = 强归并目标[r];
				if (t !== r && 成员集.has(t)) 字源强目标[r] = t;
			}
		}
		// 普通归并的两端必须直接属于该类。强附形只随主根取键。
		const 组 = members.filter((r) => 强归并目标[r] === r).sort((a, b) => a - b);
		if (组.length < 2) continue;
		for (const r of 组) {
			if (!是索引(r, 根列表.length) || r === 原始.zero_initial)
				throw Error("归并类成员重复或无效");

			const 根 = 根列表[r];

			if (/^[1-5]$/.test(根.名称) || 原始.same_stroke_roots?.includes(r))
				continue;
			for (const t of 组)
				if (t !== r) 根.空间.push({ 类别: "归并", 目标: t, 同组: 类号 });
		}
	}

	const 字源强组 = 原始.etymology_strong_groups;
	for (const 组 of 字源强组) {
		if (
			组.length < 2 ||
			new Set(组).size !== 组.length ||
			组.some((r) => !是索引(r, 根列表.length) || r === 原始.zero_initial)
		)
			throw Error("字源强归并组无效");
	}

	if (原始.zero_initial !== null && !是索引(原始.zero_initial, 根列表.length))
		throw Error("零声母索引越界");
	if (
		原始.same_stroke_roots !== null &&
		(原始.same_stroke_roots.length !== 3 ||
			new Set(原始.same_stroke_roots).size !== 3 ||
			原始.same_stroke_roots.some((r) => !是索引(r, 根列表.length)))
	)
		throw Error("同笔主根索引无效");

	const 候选: number[][] = [];
	const 部件: 部件数据[] = [];
	const 根号表 = new Map(输入.roots.map(({ id }, i) => [id, i]));
	const 停用条件 = new Map<number, number>();
	for (const [i, 根] of 输入.roots.entries()) {
		if (根.requires_disabled === undefined) continue;
		const 目标 = 根号表.get(根.requires_disabled);
		if (目标 === undefined)
			throw Error(`未知可选字根：${根.requires_disabled}`);
		停用条件.set(i, 目标);
	}
	const 整字部件 = new Set(原始.chars.map(({ whole }) => whole));
	const 键名声 = 根列表.map(() => -1);
	const 已见字根 = new Set<number>();
	for (const [i, { glyph, initials }] of 输入.chars.entries()) {
		const r = 根号表.get(glyph);
		if (r === undefined) continue;
		键名声[r] =
			已见字根.has(r) || 冻结.chars[i].initials.length !== 1
				? -1
				: initials[0] === "0"
					? 0
					: 键号(initials[0]);
		已见字根.add(r);
	}
	for (const [i, 件] of 原始.components.entries()) {
		const 起点 = 候选.length;
		for (const 候 of 件.candidates) {
			if (!候.length || 候.some((r) => !是索引(r, 根列表.length)))
				throw Error(`部件 #${部件.length} 的候选字根无效`);
			候选.push(候);
		}
		if (
			!件.splits.length ||
			件.splits.some(
				(分, i) =>
					!分.length ||
					(i > 0 && 分.length < 件.splits[i - 1].length) ||
					分.some((候) => !是索引(候, 件.candidates.length)),
			)
		)
			throw Error(`部件 #${部件.length} 的拆分无效或未按根数排序`);
		const 优先级 = 件.split_priorities;
		if (
			!Array.isArray(优先级) ||
			优先级.length !== 件.splits.length ||
			件.splits.some(
				(分, i) =>
					!Number.isSafeInteger(优先级[i]) ||
					优先级[i] < 0 ||
					(i > 0 &&
						(优先级[i] < 优先级[i - 1] ||
							(分.length > 件.splits[i - 1].length &&
								优先级[i] === 优先级[i - 1]))),
			)
		)
			throw Error(`部件 #${部件.length} 的拆分优先级无效`);
		const 原件 = 输入.components[i];
		const 框内拆分 = 原件.enclosed_split;
		if (
			框内拆分 !== undefined &&
			(!是索引(框内拆分, 件.splits.length) || 件.splits[框内拆分].length !== 2)
		)
			throw Error(`部件 ${原件.id} 的框内拆分无效`);
		if (整字部件.has(i) !== Array.isArray(原件.extended_splits))
			throw Error(
				`部件 ${原件.id} 的 extended_splits 缺失或多余，请重新生成冻结输入`,
			);
		部件.push({
			候选起点: 起点,
			拆分: 件.splits.map((分法) => 分法.map((j) => 起点 + j)),
			拆分优先级: 优先级,
			框内拆分,
			扩展拆法: 索引扩展拆法(原件, 起点, 根号表, 停用条件, 件.splits),
		});
	}

	const 冲突 = 构建冲突索引(
		原始.components.map((件) => 件.splits.length),
		原始.local_constraints,
	);

	const 频数 = 原始.chars.map(({ frequency }, i) => {
		if (
			typeof frequency !== "number" ||
			!Number.isFinite(frequency) ||
			frequency < 0
		)
			throw Error(`字 #${i} 的频数必须是非负有限数`);
		return frequency;
	});
	const 总频数 = 频数.reduce((和, 频) => 和 + 频, 0);
	if (!Number.isFinite(总频数) || 总频数 <= 0)
		throw Error("字频总和必须为有限正数");
	const 频序权重 = new Float64Array(频数.length);
	const 字序 = [...频数.keys()].sort((甲, 乙) => 频数[乙] - 频数[甲]);
	for (const [i, 序号] of 字序.entries()) 频序权重[序号] = Math.exp(-i / 2000);
	const 总权重 = 频序权重.reduce((和, 权) => 和 + 权, 0);
	const 字列表: 字数据[] = [];
	for (let 字序号 = 0; 字序号 < 原始.chars.length; 字序号++) {
		const 字 = 原始.chars[字序号];
		const 整字 = 字.whole ?? null;
		if (整字 !== null && !是索引(整字, 部件.length))
			throw Error(`整字 #${字序号} 部件索引越界`);
		const 来源表: [来源, 来源, 来源] = [
			{ 类别: "空" },
			{ 类别: "空" },
			{ 类别: "空" },
		];
		if (整字 === null) {
			if (!字.sources || 字.sources.length < 2 || 字.sources.length > 3) {
				throw Error(`复合体字 #${字序号} 来源长度非法`);
			}
			for (let k = 0; k < 字.sources.length; k++) {
				const 项 = 字.sources[k];
				if (
					项[0] === "root"
						? !是索引(项[1], 根列表.length)
						: 项[0] !== "component" ||
							!是索引(项[1], 部件.length) ||
							!是索引(项[2], 3)
				)
					throw Error(`复合体字 #${字序号} 来源索引无效`);
				来源表[k] =
					项[0] === "root"
						? { 类别: "根", 根: 项[1] }
						: { 类别: "部件", 部件: 项[1], 偏移: 项[2] };
			}
		}
		// 全零频数也先按原声母均分，再合计同键读音。
		const 原字 = 冻结.chars[字序号];
		const 比例 = new Map<string, number>();
		for (const [i, 占比] of 取声母比例(原字.initial_counts).entries()) {
			const 键 = 取键(原字.initials[i]);
			比例.set(键, (比例.get(键) ?? 0) + 占比);
		}
		let 固定声键 = 0;
		if (!比例.size) throw Error(`字 #${字序号} 缺少声母`);
		for (const 声 of 比例.keys()) {
			if (声 === "0") {
				if (原始.zero_initial === null) throw Error("缺少零声母决策");
			} else {
				const 键 = 键号(声);
				if (是小集合(键)) throw Error(`声母不能位于 B：${声}`);
				固定声键 |= 1 << 键;
			}
		}
		for (const [声, 声母占比] of 比例) {
			字列表.push({
				字序号,
				字形根: 根号表.get(输入.chars[字序号].glyph) ?? 无根,
				声: 声 === "0" ? 0 : 键号(声),
				同字声键: 固定声键,
				有零声母: 比例.has("0"),
				声母占比,
				零声母占比: 比例.get("0") ?? 0,
				字频: 频数[字序号] / 总频数,
				频序权重: 频序权重[字序号] / 总权重,
				来源: 来源表,
				整字,
			});
		}
	}
	if (!字列表.length) throw Error("输入没有可编码字");

	return {
		冻结,
		声键,
		输入,
		零声母: 原始.zero_initial,
		同笔主根: 原始.same_stroke_roots,
		根: 根列表,
		键名声,
		成字根: 已见字根,
		字源类,
		字源强目标,
		字源强组,
		归并顺序: 原始.归并顺序,
		候选,
		部件,
		字: 字列表,
		...索引词库(输入, 字列表),
		冲突,
		扩展约束: 原始.extended_constraints,
	};
}

/** 核验单个解文件（solution.json）并计算精确重码、组数、根数与完整码表 */
export function analyzeSolution(
	solutionPath: string,
	data: FeihuaData,
):
	| {
			ok: true;
			analysis: FeihuaAnalysis;
			data: FeihuaData;
			solution: ReturnType<typeof 导出解>;
	  }
	| { ok: false; error: string } {
	let 解析: ReturnType<typeof 导出解>;
	try {
		解析 = JSON.parse(readFileSync(solutionPath, "utf8"));
	} catch (错误) {
		return {
			ok: false,
			error: `解文件 JSON 解析失败：${错误 instanceof Error ? 错误.message : String(错误)}`,
		};
	}

	const 结果 = 分析解值(解析, data);
	if (!结果.ok) return 结果;
	const error = 预算错误(结果.analysis);
	return error ? { ok: false, error } : { ...结果, solution: 解析 };
}

function 安排值(data: FeihuaData, 输入: 飞花输入, r: number, i: number) {
	const 项 = data.根[r].空间[i];
	if (项.类别 !== "归并" || 项.同组 === undefined)
		return 输入.roots[r].space[i];
	return { merge: 输入.roots[项.目标].id, class: 项.同组 };
}

const 简码代价 = [0, 均衡一级简码码长, 2, 3] as const;

interface 前缀节点 {
	深度: number;
	是全码: boolean;
	最小字序号: number;
	子表: Map<number, 前缀节点>;
	子节点: 前缀节点[];
	条目: { 索引: number; 字序号: number; 频: number; 权: number }[];
	条目决策: Int8Array[];
	子决策: Uint8Array[];
	用己: Uint8Array;
}

/**
 * 给定同一首键下的全部有效条目，用前缀树状态压缩 DP 最小化均衡平均码长 + λ × 单字指数重码率。
 * 仅对正字频条目分配简码；子节点按子树最小字序号排序，同总收益时按频序权重降序、字序号升序
 * 打破平局，确保 A 区键任意整体置换下结果完全一致。
 */
export function 计算首键最优简码(
	条目列表: Iterable<number>,
	data: FeihuaData,
	全码: Uint32Array,
	字频: Float64Array,
	频序权重: Float64Array,
	简长: Uint8Array,
	简码重码权重 = 0,
): void {
	let 根: 前缀节点 | null = null;
	const 建节点 = (深度: number): 前缀节点 => ({
		深度,
		是全码: false,
		最小字序号: Number.POSITIVE_INFINITY,
		子表: new Map(),
		子节点: [],
		条目: [],
		条目决策: [],
		子决策: [],
		用己: new Uint8Array(0),
	});
	for (const i of 条目列表) {
		const 码 = 全码[i];
		if (!码) continue;
		const 长 = 码长(码);
		const 字序号 = data.字[i].字序号;
		if (!根) 根 = 建节点(1);
		let 当前 = 根;
		if (字序号 < 当前.最小字序号) 当前.最小字序号 = 字序号;
		for (let 层 = 1; 层 < 长; 层++) {
			const 键 = (码 >> (5 * 层)) & 31;
			let 下 = 当前.子表.get(键);
			if (!下) {
				下 = 建节点(层 + 1);
				当前.子表.set(键, 下);
			}
			当前 = 下;
			if (字序号 < 当前.最小字序号) 当前.最小字序号 = 字序号;
		}
		当前.是全码 = true;
		// 零字频条目不能用简码，但仍可能是全码组的首选。
		if (字频[i] > 0 || 简码重码权重 > 0) {
			当前.条目.push({ 索引: i, 字序号, 频: 字频[i], 权: 频序权重[i] });
		}
	}
	if (!根) return;

	const 负无穷 = -1e18;
	const 更优 = (
		值甲: number,
		权甲: number,
		号甲: number,
		值乙: number,
		权乙: number,
		号乙: number,
	) =>
		值甲 !== 值乙 ? 值甲 > 值乙 : 权甲 !== 权乙 ? 权甲 > 权乙 : 号甲 < 号乙;

	function 深搜(
		节点: 前缀节点,
		祖先可用: number,
	): { 值: Float64Array; 权: Float64Array; 号: Float64Array } {
		const 层 = 节点.深度;
		const 己位 = 层 <= 3 && !节点.是全码 ? 1 << (层 - 1) : 0;
		const 有效掩码 = 祖先可用 | 己位;
		const 规模 = 1 << Math.min(层, 3);
		let 值 = new Float64Array(规模).fill(负无穷);
		let 权 = new Float64Array(规模).fill(负无穷);
		let 号 = new Float64Array(规模).fill(Number.POSITIVE_INFINITY);
		值[0] = 0;
		权[0] = 0;
		号[0] = 0;

		const 条目 = 节点.条目;
		if (简码重码权重 === 0) {
			// 仅优化码长时可按字频截断。
			条目.sort(
				(甲, 乙) => 乙.频 - 甲.频 || 乙.权 - 甲.权 || 甲.字序号 - 乙.字序号,
			);
			if (条目.length > 层 - 1) 条目.length = 层 - 1;
		} else {
			条目.sort(
				(甲, 乙) => 乙.权 - 甲.权 || 乙.频 - 甲.频 || 甲.字序号 - 乙.字序号,
			);
		}
		for (const [j, 项] of 条目.entries()) {
			const 决策 = new Int8Array(规模).fill(-1);
			节点.条目决策.push(决策);
			if (项.频 === 0) continue;
			const 新值 = 值.slice();
			const 新权 = 权.slice();
			const 新号 = 号.slice();
			for (let 位 = 0; 位 < 层 - 1; 位++) {
				const 掩 = 1 << 位;
				if ((祖先可用 & 掩) === 0) continue;
				const 省键 = 项.频 * (层 - 简码代价[位 + 1]);
				for (let 态 = 0; 态 < 规模; 态++) {
					if ((态 & 掩) !== 0 || 值[态] <= 负无穷 / 2) continue;
					const 末 = 态 | 掩;
					let 候值 = 值[态] + 省键;
					if (位 < 2 && 简码重码权重 > 0) {
						// 合并子树前，低两位仅记录本全码组已用的一、二简。
						// 若排在前面的条目全已移出，当前首选移出后由下一项递补，
						// 只省下递补者的权重。否则省下自身权重。三简始终留组。
						const 已移出 = (态 & 1) + ((态 >> 1) & 1);
						const 消重 = 已移出 === j ? (条目[j + 1]?.权 ?? 0) : 项.权;
						候值 += 简码重码权重 * 消重;
					}
					const 候权 = 权[态] + 项.权;
					const 候号 = 号[态] + 项.字序号;
					if (更优(候值, 候权, 候号, 新值[末], 新权[末], 新号[末])) {
						新值[末] = 候值;
						新权[末] = 候权;
						新号[末] = 候号;
						决策[末] = 位;
					}
				}
			}
			值 = 新值;
			权 = 新权;
			号 = 新号;
		}

		// 按子树最小字序号排序子节点，使合并与浮点累加顺序与 A 区键名无关。
		节点.子节点 = [...节点.子表.values()].sort(
			(甲, 乙) => 甲.最小字序号 - 乙.最小字序号,
		);
		for (const 子 of 节点.子节点) {
			const 子果 = 深搜(子, 有效掩码);
			const 新值 = new Float64Array(规模).fill(负无穷);
			const 新权 = new Float64Array(规模).fill(负无穷);
			const 新号 = new Float64Array(规模).fill(Number.POSITIVE_INFINITY);
			const 决策 = new Uint8Array(规模);
			for (let 态 = 有效掩码; ; 态 = (态 - 1) & 有效掩码) {
				for (let 子态 = 态; ; 子态 = (子态 - 1) & 态) {
					const 留态 = 态 ^ 子态;
					if (值[留态] > 负无穷 / 2 && 子果.值[子态] > 负无穷 / 2) {
						const 候值 = 值[留态] + 子果.值[子态];
						const 候权 = 权[留态] + 子果.权[子态];
						const 候号 = 号[留态] + 子果.号[子态];
						if (更优(候值, 候权, 候号, 新值[态], 新权[态], 新号[态])) {
							新值[态] = 候值;
							新权[态] = 候权;
							新号[态] = 候号;
							决策[态] = 子态;
						}
					}
					if (子态 === 0) break;
				}
				if (态 === 0) break;
			}
			值 = 新值;
			权 = 新权;
			号 = 新号;
			节点.子决策.push(决策);
		}

		if (层 === 4) return { 值, 权, 号 };
		const 出规模 = 1 << (层 - 1);
		const 出值 = new Float64Array(出规模).fill(负无穷);
		const 出权 = new Float64Array(出规模).fill(负无穷);
		const 出号 = new Float64Array(出规模).fill(Number.POSITIVE_INFINITY);
		const 用己 = new Uint8Array(出规模);
		for (let 态 = 0; 态 < 出规模; 态++) {
			出值[态] = 值[态];
			出权[态] = 权[态];
			出号[态] = 号[态];
			if (己位) {
				const 含己 = 态 | 己位;
				if (
					值[含己] > 负无穷 / 2 &&
					更优(值[含己], 权[含己], 号[含己], 出值[态], 出权[态], 出号[态])
				) {
					出值[态] = 值[含己];
					出权[态] = 权[含己];
					出号[态] = 号[含己];
					用己[态] = 1;
				}
			}
		}
		节点.用己 = 用己;
		return { 值: 出值, 权: 出权, 号: 出号 };
	}

	function 回溯(节点: 前缀节点, 外态: number) {
		const 层 = 节点.深度;
		let 态 = 外态;
		if (层 <= 3 && 节点.用己[外态]) 态 |= 1 << (层 - 1);
		for (let c = 节点.子节点.length - 1; c >= 0; c--) {
			const 子态 = 节点.子决策[c][态];
			回溯(节点.子节点[c], 子态);
			态 ^= 子态;
		}
		for (let j = 节点.条目.length - 1; j >= 0; j--) {
			const 位 = 节点.条目决策[j][态];
			if (位 >= 0) {
				简长[节点.条目[j].索引] = 位 + 1;
				态 ^= 1 << 位;
			}
		}
	}

	深搜(根, 0);
	回溯(根, 0);
}

/** 全解共用一个 λ，各首键独立求最优简码。 */
export function 计算最优简码(
	data: FeihuaData,
	全码: Uint32Array,
	字频: Float64Array,
	频序权重: Float64Array,
	简码重码权重 = 0,
): Uint8Array {
	const 简长 = new Uint8Array(data.字.length);
	const 按首键 = new Map<number, number[]>();
	for (let i = 0; i < 全码.length; i++) {
		const 码 = 全码[i];
		if (!码) continue;
		const 首 = 码 & 31;
		const 列 = 按首键.get(首);
		if (列) 列.push(i);
		else 按首键.set(首, [i]);
	}
	for (const 列 of 按首键.values()) {
		计算首键最优简码(列, data, 全码, 字频, 频序权重, 简长, 简码重码权重);
	}
	return 简长;
}

export function 导出解(data: FeihuaData, 解: FeihuaDecision) {
	const 输入 = data.输入;
	// 内部沿用虚拟根以便增量换键，解文件中所有声母的键位统一写入 initial_keys。
	const initial_keys = { ...data.声键 };
	const assignments: Record<string, ReturnType<typeof 安排值>> = {};
	for (const [r, 根] of 输入.roots.entries()) {
		const 值 = 安排值(data, 输入, r, 解.安排[r]);
		if (r === data.零声母) {
			if (typeof 值 !== "string") throw Error("零声母须直接落键");
			initial_keys["0"] = 值;
		} else assignments[根.id] = 值;
	}
	return {
		lambda: 解.简码重码权重,
		initial_keys,
		key_name_roots: Object.fromEntries(
			[...A区键].map((k, i) => {
				const r = 解.键名根[i];
				return [k, r === 无根 ? null : 输入.roots[r].id];
			}),
		),
		assignments,
		components: Object.fromEntries(
			输入.components.map((件, i) => [
				件.id,
				{
					split: 件.splits[解.拆分[i]],
					selected_roots: Object.fromEntries(
						件.candidates.map(({ strokes }, h) => {
							const 根 = 解.选根[data.部件[i].候选起点 + h];
							return [strokes, 根 === 无根 ? null : 输入.roots[根].id];
						}),
					),
					...(解.扩展拆分[i] >= 0 ? { extended_split: 解.扩展拆分[i] } : {}),
				},
			]),
		),
	};
}

function 解析决策(
	解: Record<string, unknown>,
	data: FeihuaData,
	零声键: unknown,
) {
	const 输入 = data.输入;
	const 简码重码权重 = 解.lambda;
	if (
		typeof 简码重码权重 !== "number" ||
		!Number.isFinite(简码重码权重) ||
		简码重码权重 < 0
	)
		throw Error("lambda 须为非负有限数");
	const 表 = (值: unknown, 名称: string[], 标签: string) => {
		if (
			!是对象(值) ||
			Object.keys(值).length !== 名称.length ||
			名称.some((k) => !Object.hasOwn(值, k))
		)
			throw Error(`${标签} 缺少成员或含未知成员`);
		return 值;
	};
	表(
		解,
		["lambda", "initial_keys", "key_name_roots", "assignments", "components"],
		"解文件",
	);
	const 键位 = 表(
		解.assignments,
		输入.roots.filter((r) => r.id !== 输入.zero_initial).map((r) => r.id),
		"assignments",
	);
	const 同值 = (a: unknown, b: unknown) =>
		JSON.stringify(a) === JSON.stringify(b);
	const assignments = 输入.roots.map(({ id }, r) => {
		const 值 = r === data.零声母 ? 零声键 : 键位[id];
		const pos = data.根[r].空间.findIndex((_, i) => {
			const v = 安排值(data, 输入, r, i);
			if (是对象(v))
				return 是对象(值) && v.merge === 值.merge && v.class === 值.class;
			return 同值(v, 值);
		});
		if (pos < 0) throw Error(`字根 ${id} 的安排无效`);
		return pos;
	});
	const 部件 = 表(
		解.components,
		输入.components.map((c) => c.id),
		"components",
	);
	const 根号 = 编号表(输入.roots.map((r) => r.id));
	const 键名表 = 表(解.key_name_roots, [...A区键], "key_name_roots");
	const 键名根 = [...A区键].map((k) => {
		const id = 键名表[k];
		if (id === null) return 无根;
		if (typeof id !== "string")
			throw Error(`键 ${k} 的键名须为字根 ID 或 null`);
		return 根号(id);
	});
	const 扩展拆分: number[] = [];
	const splits: number[] = [];
	const selected_roots: number[] = [];
	for (const [i, 件] of 输入.components.entries()) {
		const 决策 = 部件[件.id];
		if (!是对象(决策)) throw Error(`部件 ${件.id} 缺少拆分`);
		const 分 = 件.splits.findIndex((s) => 同值(s, 决策.split));
		if (分 < 0) throw Error(`部件 ${件.id} 的拆分无效`);
		splits.push(分);
		if ("whole_root" in 决策)
			throw Error(`部件 ${件.id} 含已移除的 whole_root`);
		if ("word_split" in 决策)
			throw Error(`部件 ${件.id} 请从新输入中选择 extended_split`);
		let 扩展编号 = -1;
		if (决策.extended_split !== undefined) {
			const 值 = 决策.extended_split;
			if (
				typeof 值 !== "number" ||
				!Number.isInteger(值) ||
				!data.部件[i].扩展拆法[值]
			)
				throw Error(`部件 ${件.id} 的 extended_split 无效`);
			扩展编号 = 值;
		}
		扩展拆分.push(扩展编号);
		const 选 = 表(
			决策.selected_roots,
			件.candidates.map((c) => c.strokes),
			件.id,
		);
		for (const { strokes } of 件.candidates) {
			const v = 选[strokes];
			if (v !== null && typeof v !== "string")
				throw Error(`部件 ${件.id} 选根无效`);
			selected_roots.push(v === null ? 无根 : 根号(v));
		}
	}
	return {
		简码重码权重,
		assignments,
		splits,
		selected_roots,
		键名根,
		扩展拆分,
	};
}

function 分析解值(
	解析: unknown,
	data: FeihuaData,
):
	| { ok: true; analysis: FeihuaAnalysis; data: FeihuaData }
	| { ok: false; error: string } {
	if (!是对象(解析)) return { ok: false, error: "解文件顶层必须是 JSON 对象" };
	let 决策: ReturnType<typeof 解析决策>;
	try {
		if (!是对象(解析.initial_keys)) throw Error("缺少 initial_keys");
		const { "0": 零声键, ...非零声键 } = 解析.initial_keys;
		if (
			data.零声母 === null
				? 零声键 !== undefined
				: typeof 零声键 !== "string" ||
					零声键.length !== 1 ||
					!A区键.includes(零声键)
		)
			throw Error('initial_keys["0"] 须指定零声母的 A 区键');
		if (
			Object.keys(非零声键).length !== Object.keys(默认声键).length ||
			Object.keys(默认声键).some((声) => 非零声键[声] !== data.声键[声])
		)
			data = 按声键加载(data.冻结, 非零声键 as Record<string, string>);
		决策 = 解析决策(解析, data, 零声键);
	} catch (e) {
		return { ok: false, error: e instanceof Error ? e.message : String(e) };
	}
	const {
		简码重码权重,
		assignments: 安排,
		splits: 拆分,
		selected_roots: 选根,
		键名根,
		扩展拆分,
	} = 决策;

	let 小集合组数 = 0;
	let 补集合例外组数 = 0;
	for (let i = 0; i < data.根.length; i++) {
		const 项 = data.根[i].空间[安排[i]];
		if (!项)
			return { ok: false, error: `字根 ${data.根[i].名称} 的安排索引越界` };
		if (i !== data.零声母 && 项.类别 === "键") {
			if (是小集合(项.键)) 小集合组数++;
			else 补集合例外组数++;
		}
	}

	const 键 = new Uint8Array(data.根.length);
	const 分组 = new Map<number, number>();
	for (const [r, i] of 安排.entries()) {
		const 项 = data.根[r].空间[i];
		if (项.类别 !== "归并" || 项.同组 === undefined) continue;
		const 类号 = 分组.get(项.目标);
		if (类号 !== undefined && 类号 !== 项.同组)
			return { ok: false, error: `同一代表跨归并类：${data.根[项.目标].名称}` };
		分组.set(项.目标, 项.同组);
	}
	const 顺序 = [...data.归并顺序].sort(
		(a, b) => 分组顺位(data, 安排, a) - 分组顺位(data, 安排, b),
	);
	for (const r of 顺序) {
		if (!代表有效(data, 安排, r))
			return { ok: false, error: `普通组代表未独立启用：${data.根[r].名称}` };
		const 根 = data.根[r];
		const 键位 = 取根键(根, 安排[r], 键);
		if (键位 === null) {
			return {
				ok: false,
				error:
					根.空间[安排[r]].类别 === "键"
						? `字根 ${根.名称} 不能直接落在其可用声母锚点的键上`
						: `字根 ${根.名称} 的归并目标未启用或超出允许键域`,
			};
		}
		键[r] = 键位;
	}

	for (const 组 of data.字源强组) {
		if (!字源强组合法(组, 键)) {
			return {
				ok: false,
				error: `字源强归并组 ${组.map((r) => data.输入.roots[r].id).join("、")} 同区成员须同键`,
			};
		}
	}

	const 小集合根数 = 键.reduce((总, k) => 总 + Number(是小集合(k)), 0);
	const 零声键 = data.零声母 === null ? 0 : 键[data.零声母];
	if (
		data.冻结.initial_mode === "free" &&
		new Set([...Object.values(data.声键), 键表[零声键 - 1]]).size !== 20
	)
		return { ok: false, error: "声母布局须覆盖 A 区 20 键" };
	const 键名组: number[][] = [];
	const 直取根 = new Set<number>();
	for (const [i, r] of 键名根.entries()) {
		if (r === 无根) continue;
		const 组 = 取键名组(data, 安排, 键, 零声键, r);
		if (!组 || 键[r] !== A区键码[i])
			return {
				ok: false,
				error: `键 ${A区键[i]} 的键名字根 ${data.输入.roots[r].id} 不符合成字、声母或字源归并条件`,
			};
		键名组.push(组);
		直取根.add(r);
	}
	for (let r = 0; r < 键.length; r++)
		if (是无理根(data, 安排, 键, r)) 直取根.add(r);
	const 需扩展拆分 = new Set(
		data.字
			.filter((字) => 字.整字 !== null && !直取根.has(字.字形根))
			.map((字) => 字.整字),
	);

	if (data.同笔主根) {
		const 三键 = [
			键[data.同笔主根[0]],
			键[data.同笔主根[1]],
			键[data.同笔主根[2]],
		].sort((甲, 乙) => 甲 - 乙);
		if (三键[0] !== 6 || 三键[1] !== 7 || 三键[2] !== 8) {
			return { ok: false, error: "同笔三组必须一对一占用 v;/" };
		}
	}

	for (let i = 0; i < data.候选.length; i++) {
		const 根表 = data.候选[i];
		const 可用 = 根表.find((r) => 是小集合(键[r]));
		const r = 选根[i];
		if (r === 无根) {
			if (可用 !== undefined) {
				return { ok: false, error: `候选 ${i} 存在有效 B 字根但未选中` };
			}
		} else if (r >= data.根.length || !根表.includes(r) || !是小集合(键[r])) {
			return { ok: false, error: `候选 ${i} 的选根不是当前有效的 B 字根` };
		}
	}

	const 已选 = new BigUint64Array(data.冲突.字数);
	const 部件码: Array<[number, number, number]> = new Array(data.部件.length);
	for (let 件 = 0; 件 < data.部件.length; 件++) {
		const 数据 = data.部件[件];
		const 选项 = 最优拆分选项(数据, 选根);
		if (!选项.length) {
			return { ok: false, error: `部件 #${件} 没有可行拆分` };
		}
		const 分法 = 数据.拆分[拆分[件]];
		if (!分法) return { ok: false, error: `部件 #${件} 拆分索引越界` };
		if (!选项.includes(拆分[件])) {
			return {
				ok: false,
				error: `部件 #${件} 所选拆分不可行或未达到最优拆分优先级`,
			};
		}
		if (
			需扩展拆分.has(件)
				? !可行扩展选项(数据, 拆分[件], 键, 选根).includes(扩展拆分[件])
				: 扩展拆分[件] !== -1
		)
			return {
				ok: false,
				error: `部件 ${data.输入.components[件].id} 的 extended_split 与直取、当前基本拆分、可选根启停或根键域不符`,
			};
		const 号 = data.冲突.起点[件] + 拆分[件];
		if (!冲突相容(data.冲突, 号, 已选)) {
			return { ok: false, error: `部件 #${件} 违反跨部件局部拆分一致性` };
		}
		已选[号 >> 6] |= 1n << BigInt(号 & 63);
		部件码[件] = [
			分法.length > 0 ? 键[选根[分法[0]]] : 0,
			分法.length > 1 ? 键[选根[分法[1]]] : 0,
			分法.length > 2 ? 键[选根[分法[2]]] : 0,
		];
	}

	for (const 组 of data.扩展约束) {
		let 首件: number | undefined;
		for (const 件 of 组) {
			if (扩展拆分[件] < 0) continue;
			首件 ??= 件;
			if (
				data.部件[件].扩展拆法[扩展拆分[件]].根 !==
				data.部件[首件].扩展拆法[扩展拆分[首件]].根
			)
				return {
					ok: false,
					error: `部件 ${data.输入.components[首件].id} 与 ${data.输入.components[件].id} 的扩展首根选取不一致`,
				};
		}
	}

	const 全码集 = new Set<number>();
	const 全码 = new Uint32Array(data.字.length);
	const 码表行: Array<[number, string]> = [];
	let 有效条目数 = 0;
	const { 字频, 频序权重 } = 取条目权重(data, 零声键);

	for (const [i, 字] of data.字.entries()) {
		let 声 = 字.声;
		if (声 === 0) {
			if (data.零声母 === null) return { ok: false, error: "缺少零声母决策" };
			声 = 键[data.零声母];
			if (声 === 0) return { ok: false, error: "零声母必须落键" };
			if ((字.同字声键 & (1 << 声)) !== 0) continue;
		}
		let c0 = 0;
		let c1 = 0;
		let c2 = 0;
		if (直取根.has(字.字形根)) {
			c0 = 键[字.字形根];
			if (c0 === 声 && !键名根.includes(字.字形根))
				return {
					ok: false,
					error: `无理字根 ${data.输入.roots[字.字形根].id} 与成字「${data.输入.chars[字.字序号].char}」的声母同键`,
				};
		} else if (字.整字 !== null) {
			const 分 = data.部件[字.整字].扩展拆法[扩展拆分[字.整字]];
			const { 余 } = 分;
			c0 = 键[取扩展首根(分, 选根)];
			if (余.length) {
				c1 = 键[选根[余[0]]];
				if (余.length >= 2) c2 = 键[选根[余[1]]];
			} else {
				c1 = c0;
			}
		} else {
			const 取 = (源: 来源): number => {
				if (源.类别 === "空") return 0;
				if (源.类别 === "根") return 键[源.根];
				return 部件码[源.部件][源.偏移];
			};
			c0 = 取(字.来源[0]);
			c1 = 取(字.来源[1]);
			c2 = 取(字.来源[2]);
		}
		const 编码 = 拼全码(声, c0 | (c1 << 5) | (c2 << 10));
		全码[i] = 编码;
		全码集.add(编码);
		有效条目数++;
		码表行.push([字.字序号, 码字符串(编码)]);
	}

	const 简长 = 计算最优简码(data, 全码, 字频, 频序权重, 简码重码权重);
	const 实际码集 = new Set<number>();
	const 首选权重 = new Map<number, { 字频: number; 频序: number }>();
	let 单字重码率 = 0;
	let 单字指数重码率 = 0;
	const 简码行: FeihuaAnalysis["简码行"] = [];
	let 平均码长 = 0;
	let 均衡平均码长 = 0;
	for (const [i, 字] of data.字.entries()) {
		const 码 = 全码[i];
		const 全长 = 码长(码);
		const 长 = 简长[i];
		let 实际码 = 码;
		if (长 !== 0) {
			if (长 > 3 || 长 >= 全长)
				return {
					ok: false,
					error: `简码长度[${i}] 必须为 0 或严格短于全码的 1–3`,
				};
			const 简码 = 码 & ((1 << (5 * 长)) - 1);
			if (全码集.has(简码) || 实际码集.has(简码))
				return {
					ok: false,
					error: `简码[${i}] ${码字符串(简码)} 与全码或另一简码冲突`,
				};
			实际码 = 简码;
			简码行.push([字.字序号, 码字符串(码), 码字符串(简码)]);
		}
		if (!码) continue;
		实际码集.add(实际码);
		const 选重码 = 长 === 1 || 长 === 2 ? 实际码 : 码;
		// 两套权重分别决定组内首选，尤其是声母占比不同时。
		const 首选 = 首选权重.get(选重码);
		if (首选) {
			单字重码率 += Math.min(首选.字频, 字频[i]);
			单字指数重码率 += Math.min(首选.频序, 频序权重[i]);
			首选.字频 = Math.max(首选.字频, 字频[i]);
			首选.频序 = Math.max(首选.频序, 频序权重[i]);
		} else {
			首选权重.set(选重码, { 字频: 字频[i], 频序: 频序权重[i] });
		}
		const 实长 = 码长(实际码);
		平均码长 += 字频[i] * (长 === 1 ? 一级简码码长 : 实长);
		均衡平均码长 += 字频[i] * (长 === 1 ? 均衡一级简码码长 : 实长);
	}

	// 词已按频数降序排列，不同词长共享一个候选表。
	const 已见词码 = new Uint8Array(1 << 20);
	let 选重词频 = 0;
	for (const 词 of data.词) {
		const 码 = 拼词码(词, 全码, 零声键);
		if (已见词码[码]) 选重词频 += 词.频数;
		已见词码[码] = 1;
	}
	const 词重码率 = 选重词频 / data.总词频;
	return {
		ok: true,
		data,
		analysis: {
			决策: { 简码重码权重, 安排, 拆分, 选根, 键名根, 扩展拆分 },
			键名组,
			直取根,
			键: Array.from(键, (位) => (位 === 0 ? null : 键表[位 - 1])),
			实际选重数: 有效条目数 - 首选权重.size,
			全码选重数: 有效条目数 - 全码集.size,
			单字重码率,
			单字指数重码率,
			词重码率,
			混合重码率: 混合重码率(单字指数重码率, 词重码率),
			均衡平均码长,
			平均码长,
			小集合组数,
			小集合根数,
			补集合例外组数,
			码表行,
			简码行,
		},
	};
}

function 预算错误({ 小集合组数, 小集合根数, 补集合例外组数 }: FeihuaAnalysis) {
	if (
		小集合组数 > B_GROUP_LIMIT ||
		小集合根数 > B_ROOT_LIMIT ||
		补集合例外组数 > COMPLEMENT_GROUP_LIMIT
	)
		return `超出固定预算上限：B ${小集合组数}/${B_GROUP_LIMIT} 组、${小集合根数}/${B_ROOT_LIMIT} 根，补集合 ${补集合例外组数}/${COMPLEMENT_GROUP_LIMIT} 组`;
}

/** 独立客观评分入口：固定硬上限（B≤50组、B≤150根、补集合例外≤30组），不接受外部参数覆盖 */
export function score(
	solution: unknown,
	data: FeihuaData,
): SolutionScoreResult {
	const 结果 = 分析解值(solution, data);
	if (!结果.ok) return { valid: false, error: 结果.error };
	const { analysis } = 结果;

	const objectives = {
		balanced_average_code_length: analysis.均衡平均码长,
		mixed_collision_rate: analysis.混合重码率,
	};
	const metrics = {
		actual_collisions: analysis.实际选重数,
		full_code_collisions: analysis.全码选重数,
		character_collision_rate: analysis.单字重码率,
		character_exponential_collision_rate: analysis.单字指数重码率,
		word_collision_rate: analysis.词重码率,
		b_groups: analysis.小集合组数,
		b_roots: analysis.小集合根数,
		complement_groups: analysis.补集合例外组数,
		average_code_length: analysis.平均码长,
	};
	const error = 预算错误(analysis);
	if (error) return { valid: false, metrics, error };

	return {
		valid: true,
		objectives,
		metrics,
	};
}

/** 将解映射回配置对象的 form.mapping（供 postprocess.ts 复用） */
export function applyDecisionToMapping(
	data: FeihuaData,
	analysis: FeihuaAnalysis,
	mapping: Record<string, unknown>,
): void {
	for (const [声, 键] of Object.entries(data.声键)) mapping[`声-${声}`] = 键;
	for (let i = 0; i < data.根.length; i++) {
		const 根 = data.根[i];
		const 项 = 根.空间[analysis.决策.安排[i]];
		if (项.类别 === "关闭") {
			delete mapping[根.名称];
		} else if (项.类别 === "键") {
			mapping[根.名称] = 键表[项.键 - 1];
		} else if (项.类别 === "归并") {
			mapping[根.名称] = { element: data.根[项.目标].名称 };
		} else {
			mapping[根.名称] = { element: 项.锚点 };
		}
	}
}

let 数据: ReturnType<typeof loadData> | undefined;

export default function evaluate(solution: Solution): SolutionScoreResult {
	数据 ??= loadData(join(输出目录, "input.json"));
	return score(solution, 数据);
}

function 主程序() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: { help: { type: "boolean", short: "h" } },
	});
	if (values.help || positionals.length > 1) {
		console.log("用法：bun feihua/score.ts [feihua/output/solution.json]");
		process.exit(values.help ? 0 : 2);
	}
	const [解路径 = 默认解] = positionals;
	let 解: Solution;
	try {
		解 = JSON.parse(readFileSync(解路径, "utf8"));
	} catch (错误) {
		const error = `无法读取 JSON 解 ${解路径}：${String(错误)}`;
		console.log(JSON.stringify({ valid: false, error }, null, 2));
		process.exit(1);
	}
	const result = evaluate(解);
	console.log(JSON.stringify(result, null, 2));
	process.exit(result.valid ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename)
	主程序();
