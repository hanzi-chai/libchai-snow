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

const 大集合键 = "bpmfdtnlgkhjqxzcsryw";
const 小集合键 = "aoeiuv;/";
const 同笔键 = "v;/";
const 补集合键 = `${大集合键},.`;
export const 默认声键: Record<string, string> = Object.fromEntries(
	[...大集合键, "zh", "ch", "sh", "yu"].map((声) => [声, 声[0]]),
);
const 键表 = `${小集合键}${补集合键}`;
export const 大集合键码 = [...大集合键].map(键号);
export const 无根 = 0xffffffff;

// 固定硬上限，不接受外部参数覆盖
export const SMALL_GROUP_LIMIT = 50;
export const SMALL_ROOT_LIMIT = 150;
export const COMPLEMENT_GROUP_LIMIT = 30;
export const 一级简码码长 = 2;
export const 均衡一级简码码长 = 1.5;

export type 英文键域 = "small" | "complement" | "full" | "same_stroke";
export type 求解字根 = {
	id: string;
	domain: 英文键域;
	optional?: boolean;
	fixed_key?: string;
	weight?: number;
	anchors?: string[];
	key_name_initial?: string;
};
export type 求解扩展拆分 =
	| { root: string; rest: string[] }
	| { initial: string; requires_disabled?: string; rest: string[] };
export type 求解部件 = {
	id: string;
	splits: string[][];
	split_priorities: number[];
	enclosed_split?: number;
	extended_splits?: 求解扩展拆分[];
};
export type 求解来源 = { root: string } | { component: string; index: number };
export type 求解局部约束项 = { component: string; split: number };
export type 求解词 = { word: string; initials: string[]; frequency: number };
export type 求解字 = {
	char: string;
	initials: string[];
	initial_counts?: number[];
	frequency: number;
	whole?: string;
	sources?: 求解来源[];
	root?: string;
};
export type 飞花输入 = {
	roots: 求解字根[];
	same_stroke_roots: [string, string, string] | null;
	same_key_groups: string[][];
	same_zone_groups: string[][];
	hyperedges: string[][];
	components: 求解部件[];
	local_constraints: 求解局部约束项[][][];
	extended_constraints: string[][];
	chars: 求解字[];
	words: 求解词[];
};
type 键域 = 英文键域;

export function 扩展首根标识(分: 求解扩展拆分): string {
	return "root" in 分
		? `r:${分.root}`
		: `i:${分.initial}:${分.requires_disabled ?? ""}`;
}

export function 唯一扩展首根(件: 求解部件): string | undefined {
	let 首根: string | undefined;
	for (const 分 of 件.extended_splits ?? []) {
		const 标 = 扩展首根标识(分);
		if (首根 !== undefined && 首根 !== 标) return undefined;
		首根 = 标;
	}
	return 首根;
}

type 布局 =
	| { 类别: "关闭" }
	| { 类别: "键"; 键: number }
	| { 类别: "声"; 键: number; 锚点: string }
	| { 类别: "归并"; 目标: number };

interface 根数据 {
	名称: string;
	落键: 键域;
	权: number;
	空间: 布局[];
	固定锚键: number;
	零声锚点: number | null;
}

interface 部件数据 {
	拆分: number[][];
	拆分优先级: number[];
	框内拆分?: number;
	扩展拆法: {
		根: number;
		首声键: number;
		需停用?: number;
		余: number[];
	}[];
}

export function 最优拆分选项(件: 部件数据, 键: Uint8Array) {
	const 选项: number[] = [];
	let 最优 = Infinity;
	for (const [i, 分] of 件.拆分.entries()) {
		const 优先级 = 件.拆分优先级[i];
		if (优先级 > 最优) break;
		if (分.every((r) => 是小集合(键[r]))) {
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
		件.拆分[框].every((r) => 是小集合(键[r]))
	)
		选项.push(框);
	return 选项;
}

/** 返回整字部件当前可用的扩展拆法下标列表，-1 表示沿用当前基本拆分。 */
export function 可行扩展选项(件: 部件数据, 键: Uint8Array) {
	const 选项 = [-1];
	for (const [i, 分] of 件.扩展拆法.entries()) {
		const 首可用 =
			分.根 >= 0
				? 键[分.根] !== 0 && !是小集合(键[分.根])
				: 分.需停用 === undefined || 键[分.需停用] === 0;
		if (首可用 && 分.余.every((r) => 是小集合(键[r]))) {
			选项.push(i);
		}
	}
	return 选项;
}

export function 扩展首根键(
	分: 部件数据["扩展拆法"][number],
	键: Uint8Array,
	零声键: number,
): number {
	return 分.根 >= 0 ? 键[分.根] : 分.首声键 || 零声键;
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
	零声母: number;
	同笔主根: [number, number, number] | null;
	根: 根数据[];
	键名声: number[];
	强归并组: number[][];
	字源强组: number[][];
	视觉超边: number[][];
	根视觉超边: number[][];
	归并顺序: number[];
	部件: 部件数据[];
	字: 字数据[];
	冲突: 冲突索引;
	扩展约束: number[][];
}

export interface FeihuaDecision {
	简码重码权重: number;
	安排: number[];
	拆分: number[];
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

function 位数32(x: number): number {
	let n = x;
	n -= (n >>> 1) & 0x55555555;
	n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
	return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function 位数大(x: bigint): number {
	let n = x;
	let 计 = 0;
	while (n > 0n) {
		n &= n - 1n;
		计++;
	}
	return 计;
}

function 找并查集根(父: number[], x: number): number {
	let 根 = x;
	while (父[根] !== 根) 根 = 父[根];
	let 游 = x;
	while (父[游] !== 根) {
		const 下 = 父[游];
		父[游] = 根;
		游 = 下;
	}
	return 根;
}

interface 锚定超边32 {
	点: number;
	触锚: boolean;
}

interface 锚定超边大 {
	点: bigint;
	触锚: boolean;
	编号?: number;
}

function 评估超边集32(总点数: number, 边列表: 锚定超边32[], 选中: number[]) {
	const m = 选中.length;
	let 覆盖 = 0;
	const 父 = Array.from({ length: m }, (_, i) => i);
	const 有锚 = new Uint8Array(m);
	for (let i = 0; i < m; i++) {
		const ei = 边列表[选中[i]];
		覆盖 |= ei.点;
		if (ei.触锚) 有锚[i] = 1;
		for (let j = 0; j < i; j++) {
			if ((ei.点 & 边列表[选中[j]].点) !== 0) {
				const a = 找并查集根(父, i),
					b = 找并查集根(父, j);
				if (a !== b) {
					父[a] = b;
					有锚[b] |= 有锚[a];
				}
			}
		}
	}
	let 自由分量 = 0;
	for (let i = 0; i < m; i++) {
		if (父[i] === i && !有锚[i]) 自由分量++;
	}
	return 自由分量 + m + 2 * (总点数 - 位数32(覆盖));
}

function 评估超边集大(总点数: number, 边列表: 锚定超边大[], 选中: number[]) {
	const m = 选中.length;
	let 覆盖 = 0n;
	const 父 = Array.from({ length: m }, (_, i) => i);
	const 有锚 = new Uint8Array(m);
	for (let i = 0; i < m; i++) {
		const ei = 边列表[选中[i]];
		覆盖 |= ei.点;
		if (ei.触锚) 有锚[i] = 1;
		for (let j = 0; j < i; j++) {
			if ((ei.点 & 边列表[选中[j]].点) !== 0n) {
				const a = 找并查集根(父, i),
					b = 找并查集根(父, j);
				if (a !== b) {
					父[a] = b;
					有锚[b] |= 有锚[a];
				}
			}
		}
	}
	let 自由分量 = 0;
	for (let i = 0; i < m; i++) {
		if (父[i] === i && !有锚[i]) 自由分量++;
	}
	return 自由分量 + m + 2 * (总点数 - 位数大(覆盖));
}

function 求解连通分量32(
	分量点掩码: number,
	原边列表: 锚定超边32[],
	需输出解: boolean,
): { 代价: number; 选中: 锚定超边32[] } {
	const m = 原边列表.length;
	if (m === 1)
		return {
			代价: 原边列表[0].触锚 ? 1 : 2,
			选中: 需输出解 ? [原边列表[0]] : [],
		};
	if (m === 2)
		return {
			代价: 原边列表[0].触锚 || 原边列表[1].触锚 ? 2 : 3,
			选中: 需输出解 ? [原边列表[0], 原边列表[1]] : [],
		};

	const 边列表 = [...原边列表].sort(
		(a, b) => 位数32(b.点) + Number(b.触锚) - (位数32(a.点) + Number(a.触锚)),
	);
	const 点数 = 位数32(分量点掩码);
	const 后缀并 = new Int32Array(m + 1);
	const 后缀触锚 = new Uint8Array(m + 1);
	for (let i = m - 1; i >= 0; i--) {
		后缀并[i] = 后缀并[i + 1] | 边列表[i].点;
		后缀触锚[i] = 后缀触锚[i + 1] | Number(边列表[i].触锚);
	}

	// 先用贪心拿到紧上界，大幅收紧分支定界剪枝。
	let 最优 = 2 * 点数;
	let 最优边索引: number[] = [];
	{
		const 已选: number[] = [];
		const 已用 = new Uint8Array(m);
		let 当前 = 最优;
		for (;;) {
			let 佳 = -1,
				佳值 = 当前;
			for (let i = 0; i < m; i++) {
				if (已用[i]) continue;
				已选.push(i);
				const 值 = 评估超边集32(点数, 边列表, 已选);
				已选.pop();
				if (值 < 佳值) {
					佳值 = 值;
					佳 = i;
				}
			}
			if (佳 === -1) break;
			已用[佳] = 1;
			已选.push(佳);
			当前 = 佳值;
		}
		最优 = 当前;
		if (需输出解) 最优边索引 = 已选;
	}

	const 路径: number[] = [];
	function 搜索(
		序号: number,
		已选数: number,
		已覆盖: number,
		锚定掩码: number,
		自由分量: number[],
	) {
		const 未盖掩码 = 分量点掩码 & ~已覆盖;
		const 未盖 = 位数32(未盖掩码);
		const 当前 = 自由分量.length + 已选数 + 2 * 未盖;
		if (当前 < 最优) {
			最优 = 当前;
			if (需输出解) 最优边索引 = [...路径];
		}
		if (序号 === m) return;

		const 余并 = 后缀并[序号];
		const 必孤立 = 位数32(未盖掩码 & ~余并);
		const 可盖掩码 = 未盖掩码 & 余并;
		const 可盖 = 位数32(可盖掩码);
		let 最大覆盖 = 0;
		if (可盖 > 0) {
			for (let j = 序号; j < m; j++) {
				const 盖 = 位数32(边列表[j].点 & 可盖掩码);
				if (盖 > 最大覆盖) 最大覆盖 = 盖;
			}
		}
		const 最少增边 = 可盖 > 0 ? Math.ceil(可盖 / 最大覆盖) : 0;
		const 最少自由 =
			锚定掩码 !== 0 || 后缀触锚[序号] ? 0 : 已选数 > 0 || 可盖 > 0 ? 1 : 0;
		if (最少自由 + 已选数 + 最少增边 + 2 * 必孤立 >= 最优) return;

		const e = 边列表[序号];
		const 必选 = (e.点 & 未盖掩码 & ~后缀并[序号 + 1]) !== 0;
		const 新盖 = e.点 & 未盖掩码;
		let 触及自由 = 0;
		let 合并掩码 = e.点;
		const 下自由: number[] = [];
		for (let c = 0; c < 自由分量.length; c++) {
			if ((自由分量[c] & e.点) !== 0) {
				触及自由++;
				合并掩码 |= 自由分量[c];
			} else {
				下自由.push(自由分量[c]);
			}
		}
		const 已触锚 = e.触锚 || (e.点 & 锚定掩码) !== 0;
		const 下锚定 = 已触锚 ? 锚定掩码 | 合并掩码 : 锚定掩码;
		if (!已触锚) 下自由.push(合并掩码);

		const 无用 = 新盖 === 0 && (已触锚 ? 触及自由 <= 1 : 触及自由 <= 2);
		if (!无用) {
			if (需输出解) 路径.push(序号);
			搜索(序号 + 1, 已选数 + 1, 已覆盖 | e.点, 下锚定, 下自由);
			if (需输出解) 路径.pop();
		}
		if (!必选) 搜索(序号 + 1, 已选数, 已覆盖, 锚定掩码, 自由分量);
	}

	搜索(0, 0, 0, 0, []);
	return { 代价: 最优, 选中: 需输出解 ? 最优边索引.map((i) => 边列表[i]) : [] };
}

function 求解连通分量大(
	分量点掩码: bigint,
	原边列表: 锚定超边大[],
	需输出解: boolean,
): { 代价: number; 选中: 锚定超边大[] } {
	const m = 原边列表.length;
	if (m === 1)
		return {
			代价: 原边列表[0].触锚 ? 1 : 2,
			选中: 需输出解 ? [原边列表[0]] : [],
		};
	if (m === 2)
		return {
			代价: 原边列表[0].触锚 || 原边列表[1].触锚 ? 2 : 3,
			选中: 需输出解 ? [原边列表[0], 原边列表[1]] : [],
		};

	const 边列表 = [...原边列表].sort(
		(a, b) => 位数大(b.点) + Number(b.触锚) - (位数大(a.点) + Number(a.触锚)),
	);
	const 点数 = 位数大(分量点掩码);
	const 后缀并 = new Array<bigint>(m + 1).fill(0n);
	const 后缀触锚 = new Uint8Array(m + 1);
	for (let i = m - 1; i >= 0; i--) {
		后缀并[i] = 后缀并[i + 1] | 边列表[i].点;
		后缀触锚[i] = 后缀触锚[i + 1] | Number(边列表[i].触锚);
	}

	let 最优 = 2 * 点数;
	let 最优边索引: number[] = [];
	{
		const 已选: number[] = [];
		const 已用 = new Uint8Array(m);
		let 当前 = 最优;
		for (;;) {
			let 佳 = -1,
				佳值 = 当前;
			for (let i = 0; i < m; i++) {
				if (已用[i]) continue;
				已选.push(i);
				const 值 = 评估超边集大(点数, 边列表, 已选);
				已选.pop();
				if (值 < 佳值) {
					佳值 = 值;
					佳 = i;
				}
			}
			if (佳 === -1) break;
			已用[佳] = 1;
			已选.push(佳);
			当前 = 佳值;
		}
		最优 = 当前;
		if (需输出解) 最优边索引 = 已选;
	}

	const 路径: number[] = [];
	function 搜索(
		序号: number,
		已选数: number,
		已覆盖: bigint,
		锚定掩码: bigint,
		自由分量: bigint[],
	) {
		const 未盖掩码 = 分量点掩码 & ~已覆盖;
		const 未盖 = 位数大(未盖掩码);
		const 当前 = 自由分量.length + 已选数 + 2 * 未盖;
		if (当前 < 最优) {
			最优 = 当前;
			if (需输出解) 最优边索引 = [...路径];
		}
		if (序号 === m) return;

		const 余并 = 后缀并[序号];
		const 必孤立 = 位数大(未盖掩码 & ~余并);
		const 可盖掩码 = 未盖掩码 & 余并;
		const 可盖 = 位数大(可盖掩码);
		let 最大覆盖 = 0;
		if (可盖 > 0) {
			for (let j = 序号; j < m; j++) {
				const 盖 = 位数大(边列表[j].点 & 可盖掩码);
				if (盖 > 最大覆盖) 最大覆盖 = 盖;
			}
		}
		const 最少增边 = 可盖 > 0 ? Math.ceil(可盖 / 最大覆盖) : 0;
		const 最少自由 =
			锚定掩码 !== 0n || 后缀触锚[序号] ? 0 : 已选数 > 0 || 可盖 > 0 ? 1 : 0;
		if (最少自由 + 已选数 + 最少增边 + 2 * 必孤立 >= 最优) return;

		const e = 边列表[序号];
		const 必选 = (e.点 & 未盖掩码 & ~后缀并[序号 + 1]) !== 0n;
		const 新盖 = e.点 & 未盖掩码;
		let 触及自由 = 0;
		let 合并掩码 = e.点;
		const 下自由: bigint[] = [];
		for (let c = 0; c < 自由分量.length; c++) {
			if ((自由分量[c] & e.点) !== 0n) {
				触及自由++;
				合并掩码 |= 自由分量[c];
			} else {
				下自由.push(自由分量[c]);
			}
		}
		const 已触锚 = e.触锚 || (e.点 & 锚定掩码) !== 0n;
		const 下锚定 = 已触锚 ? 锚定掩码 | 合并掩码 : 锚定掩码;
		if (!已触锚) 下自由.push(合并掩码);

		const 无用 = 新盖 === 0n && (已触锚 ? 触及自由 <= 1 : 触及自由 <= 2);
		if (!无用) {
			if (需输出解) 路径.push(序号);
			搜索(序号 + 1, 已选数 + 1, 已覆盖 | e.点, 下锚定, 下自由);
			if (需输出解) 路径.pop();
		}
		if (!必选) 搜索(序号 + 1, 已选数, 已覆盖, 锚定掩码, 自由分量);
	}

	搜索(0, 0, 0n, 0n, []);
	return { 代价: 最优, 选中: 需输出解 ? 最优边索引.map((i) => 边列表[i]) : [] };
}

/**
 * 按模型 3（α = 0.5，支持零成本锚点）精确计算单键上给定去重视觉根集合的组数两倍值：
 * min_{S ⊆ E_k} (c_free(S) + |S| + 2·|V_k \ ⋃S|)，
 * 其中 V_k 为需计费视觉根（与 M_k 不相交），M_k 为该键上的声母锚点视觉根（小集合为空），
 * c_free(S) 为 S 在 V_k 上的连通分量中不含任何触锚超边的分量数。
 */
export function 计算单键组数两倍(
	data: FeihuaData,
	待盖视觉根: readonly number[],
	锚点视觉根?: ReadonlySet<number>,
): number {
	const n = 待盖视觉根.length;
	if (n === 0) return 0;
	const 有锚 = 锚点视觉根 !== undefined && 锚点视觉根.size > 0;
	if (n === 1) {
		if (有锚) {
			for (const e of data.根视觉超边[待盖视觉根[0]]) {
				if (data.视觉超边[e].some((v) => 锚点视觉根.has(v))) return 1;
			}
		}
		return 2;
	}

	if (n <= 30) {
		const 命中掩码 = new Map<number, number>();
		for (let i = 0; i < n; i++) {
			const 位 = 1 << i;
			for (const e of data.根视觉超边[待盖视觉根[i]]) {
				命中掩码.set(e, (命中掩码.get(e) ?? 0) | 位);
			}
		}
		const 触锚边 = new Set<number>();
		if (有锚) {
			for (const v of 锚点视觉根) {
				for (const e of data.根视觉超边[v]) {
					if (命中掩码.has(e)) 触锚边.add(e);
				}
			}
		}
		const 候选: 锚定超边32[] = [];
		for (const [e, 掩码] of 命中掩码) {
			const 触锚 = 触锚边.has(e);
			if (触锚 || (掩码 & (掩码 - 1)) !== 0) 候选.push({ 点: 掩码, 触锚 });
		}
		if (!候选.length) return 2 * n;
		const 极大: 锚定超边32[] = [];
		for (let i = 0; i < 候选.length; i++) {
			const a = 候选[i];
			let 被含 = false;
			for (let j = 0; j < 候选.length; j++) {
				if (i === j) continue;
				const b = 候选[j];
				if (
					(a.点 & b.点) === a.点 &&
					(!a.触锚 || b.触锚) &&
					(a.点 !== b.点 || a.触锚 !== b.触锚 || j < i)
				) {
					被含 = true;
					break;
				}
			}
			if (!被含) 极大.push(a);
		}
		let 全部并 = 0;
		for (const e of 极大) 全部并 |= e.点;
		let 总代价 = 2 * (n - 位数32(全部并));
		const 访问 = new Uint8Array(极大.length);
		for (let 始 = 0; 始 < 极大.length; 始++) {
			if (访问[始]) continue;
			const 队列 = [始];
			访问[始] = 1;
			const 块边: 锚定超边32[] = [];
			let 块点 = 0;
			while (队列.length) {
				const u = 队列.pop();
				if (u === undefined) break;
				const eu = 极大[u];
				块边.push(eu);
				块点 |= eu.点;
				for (let v = 0; v < 极大.length; v++) {
					if (!访问[v] && (eu.点 & 极大[v].点) !== 0) {
						访问[v] = 1;
						队列.push(v);
					}
				}
			}
			总代价 += 求解连通分量32(块点, 块边, false).代价;
		}
		return 总代价;
	}

	const 命中掩码 = new Map<number, bigint>();
	for (let i = 0; i < n; i++) {
		const 位 = 1n << BigInt(i);
		for (const e of data.根视觉超边[待盖视觉根[i]]) {
			命中掩码.set(e, (命中掩码.get(e) ?? 0n) | 位);
		}
	}
	const 触锚边 = new Set<number>();
	if (有锚) {
		for (const v of 锚点视觉根) {
			for (const e of data.根视觉超边[v]) {
				if (命中掩码.has(e)) 触锚边.add(e);
			}
		}
	}
	const 候选: 锚定超边大[] = [];
	for (const [e, 掩码] of 命中掩码) {
		const 触锚 = 触锚边.has(e);
		if (触锚 || (掩码 & (掩码 - 1n)) !== 0n) 候选.push({ 点: 掩码, 触锚 });
	}
	if (!候选.length) return 2 * n;
	const 极大: 锚定超边大[] = [];
	for (let i = 0; i < 候选.length; i++) {
		const a = 候选[i];
		let 被含 = false;
		for (let j = 0; j < 候选.length; j++) {
			if (i === j) continue;
			const b = 候选[j];
			if (
				(a.点 & b.点) === a.点 &&
				(!a.触锚 || b.触锚) &&
				(a.点 !== b.点 || a.触锚 !== b.触锚 || j < i)
			) {
				被含 = true;
				break;
			}
		}
		if (!被含) 极大.push(a);
	}
	let 全部并 = 0n;
	for (const e of 极大) 全部并 |= e.点;
	let 总代价 = 2 * (n - 位数大(全部并));
	const 访问 = new Uint8Array(极大.length);
	for (let 始 = 0; 始 < 极大.length; 始++) {
		if (访问[始]) continue;
		const 队列 = [始];
		访问[始] = 1;
		const 块边: 锚定超边大[] = [];
		let 块点 = 0n;
		while (队列.length) {
			const u = 队列.pop();
			if (u === undefined) break;
			const eu = 极大[u];
			块边.push(eu);
			块点 |= eu.点;
			for (let v = 0; v < 极大.length; v++) {
				if (!访问[v] && (eu.点 & 极大[v].点) !== 0n) {
					访问[v] = 1;
					队列.push(v);
				}
			}
		}
		总代价 += 求解连通分量大(块点, 块边, false).代价;
	}
	return 总代价;
}

/** 计算给定键位下全部 8 个小集合键的小集合总组数（0.5 步长）。 */
export function 计算小集合组数(data: FeihuaData, 键: Uint8Array): number {
	const 键根集: number[][] = Array.from({ length: 8 }, () => []);
	for (let r = 0; r < data.输入.roots.length; r++) {
		const k = 键[r];
		if (是小集合(k)) 键根集[k - 1].push(r);
	}
	let 总两倍 = 0;
	for (const 集 of 键根集) {
		总两倍 += 计算单键组数两倍(data, 集);
	}
	return 总两倍 / 2;
}

/** 计算给定安排与键位下全部 22 个补集合键（大集合 20 键及 , .）的例外组数（0.5 步长）。 */
export function 计算补集合例外组数(
	data: FeihuaData,
	安排: readonly number[],
	键: Uint8Array,
): number {
	const 锚点集 = Array.from({ length: 22 }, () => new Set<number>());
	const 直落集: number[][] = Array.from({ length: 22 }, () => []);
	const 布局根数 = data.输入.roots.length;
	for (let r = 0; r < 布局根数; r++) {
		const k = 键[r];
		if (k === 0 || 是小集合(k)) continue;
		const c = k - 9;
		if (data.根[r].空间[安排[r]].类别 === "键") 直落集[c].push(r);
		else 锚点集[c].add(r);
	}
	let 总两倍 = 0;
	for (let c = 0; c < 22; c++) {
		总两倍 += 计算单键组数两倍(data, 直落集[c], 锚点集[c]);
	}
	return 总两倍 / 2;
}

/** 返回单键的最优组数两倍值及按最优覆盖连通族归并后的字根分组（供字根图排版，兼容小集合与补集合）。 */
export function 计算单键最优分组(
	data: FeihuaData,
	键根列表: readonly number[],
	锚点视觉根?: ReadonlySet<number>,
): { 组数两倍: number; 连通族: number[][] } {
	const 视觉根 = 锚点视觉根
		? 键根列表.filter((r) => !锚点视觉根.has(r))
		: [...键根列表];
	const n = 视觉根.length;
	if (n === 0) return { 组数两倍: 0, 连通族: [] };
	const 有锚 = 锚点视觉根 !== undefined && 锚点视觉根.size > 0;
	if (n === 1) {
		let 组数两倍 = 2;
		if (有锚) {
			for (const e of data.根视觉超边[视觉根[0]]) {
				if (data.视觉超边[e].some((v) => 锚点视觉根.has(v))) {
					组数两倍 = 1;
					break;
				}
			}
		}
		return { 组数两倍, 连通族: [[视觉根[0]]] };
	}

	const 命中掩码 = new Map<number, bigint>();
	for (let i = 0; i < n; i++) {
		const 位 = 1n << BigInt(i);
		for (const e of data.根视觉超边[视觉根[i]]) {
			命中掩码.set(e, (命中掩码.get(e) ?? 0n) | 位);
		}
	}
	const 触锚边 = new Set<number>();
	if (有锚) {
		for (const v of 锚点视觉根) {
			for (const e of data.根视觉超边[v]) {
				if (命中掩码.has(e)) 触锚边.add(e);
			}
		}
	}
	const 候选: 锚定超边大[] = [];
	for (const [e, 掩码] of 命中掩码) {
		const 触锚 = 触锚边.has(e);
		if (触锚 || (掩码 & (掩码 - 1n)) !== 0n) 候选.push({ 点: 掩码, 触锚 });
	}
	const 极大: 锚定超边大[] = [];
	for (let i = 0; i < 候选.length; i++) {
		const a = 候选[i];
		let 被含 = false;
		for (let j = 0; j < 候选.length; j++) {
			if (i === j) continue;
			const b = 候选[j];
			if (
				(a.点 & b.点) === a.点 &&
				(!a.触锚 || b.触锚) &&
				(a.点 !== b.点 || a.触锚 !== b.触锚 || j < i)
			) {
				被含 = true;
				break;
			}
		}
		if (!被含) 极大.push(a);
	}

	const 父 = Array.from({ length: n }, (_, i) => i);
	const 合并边 = (掩码: bigint) => {
		let 首 = -1;
		for (let i = 0; i < n; i++) {
			if ((掩码 & (1n << BigInt(i))) === 0n) continue;
			if (首 === -1) 首 = 找并查集根(父, i);
			else 父[找并查集根(父, i)] = 首;
		}
	};

	let 全部并 = 0n;
	for (const e of 极大) 全部并 |= e.点;
	let 总两倍 = 2 * (n - 位数大(全部并));
	const 访问 = new Uint8Array(极大.length);
	for (let 始 = 0; 始 < 极大.length; 始++) {
		if (访问[始]) continue;
		const 队列 = [始];
		访问[始] = 1;
		const 块边: 锚定超边大[] = [];
		let 块点 = 0n;
		while (队列.length) {
			const u = 队列.pop();
			if (u === undefined) break;
			const eu = 极大[u];
			块边.push(eu);
			块点 |= eu.点;
			for (let v = 0; v < 极大.length; v++) {
				if (!访问[v] && (eu.点 & 极大[v].点) !== 0n) {
					访问[v] = 1;
					队列.push(v);
				}
			}
		}
		const 解 = 求解连通分量大(块点, 块边, true);
		总两倍 += 解.代价;
		for (const e of 解.选中) 合并边(e.点);
	}

	const 族表 = new Map<number, number[]>();
	for (let i = 0; i < n; i++) {
		const 根 = 找并查集根(父, i);
		const 族 = 族表.get(根) ?? [];
		族.push(视觉根[i]);
		族表.set(根, 族);
	}
	return { 组数两倍: 总两倍, 连通族: [...族表.values()] };
}

export interface 小集合必选超边 {
	原边: string[][];
	视觉根: string[];
}

export interface 小集合必选分组 {
	组数: number;
	固定单笔: boolean;
	视觉点: string[];
	超边: 小集合必选超边[];
}

export interface 小集合必选组分析 {
	总组数: number;
	上限: number;
	根数: number;
	根数上限: number;
	视觉根数: number;
	分组: 小集合必选分组[];
}

/** 按模型 3（α = 0.5）精确分解必在小集合的字根最小组数及对应最优覆盖分组（供预处理核查展示）。 */
export function 分析小集合必选组数(data: FeihuaData): 小集合必选组分析 {
	const 布局根 = data.输入.roots;
	const 视觉根: number[] = [];
	let 根数 = 0;
	for (let r = 0; r < 布局根.length; r++) {
		const 项 = 布局根[r];
		if ((项.domain !== "small" && 项.domain !== "same_stroke") || 项.optional)
			continue;
		根数 += 项.weight ?? 1;
		视觉根.push(r);
	}
	const n = 视觉根.length;
	const 视觉名 = (i: number) => data.根[视觉根[i]].名称;

	const 命中掩码 = new Map<number, bigint>();
	for (let i = 0; i < n; i++) {
		const 位 = 1n << BigInt(i);
		for (const e of data.根视觉超边[视觉根[i]]) {
			命中掩码.set(e, (命中掩码.get(e) ?? 0n) | 位);
		}
	}

	const 同掩码边 = new Map<bigint, number[]>();
	for (const [e, 掩码] of 命中掩码) {
		if ((掩码 & (掩码 - 1n)) === 0n) continue;
		const 列表 = 同掩码边.get(掩码);
		if (列表) 列表.push(e);
		else 同掩码边.set(掩码, [e]);
	}
	const 候选 = [...同掩码边.entries()].map(([点, 边组]) => ({ 点, 边组 }));
	const 极大: { 点: bigint; 边组: number[] }[] = [];
	for (let i = 0; i < 候选.length; i++) {
		const a = 候选[i];
		let 被含 = false;
		for (let j = 0; j < 候选.length; j++) {
			if (i !== j && (a.点 & 候选[j].点) === a.点) {
				被含 = true;
				break;
			}
		}
		if (!被含) 极大.push(a);
	}

	const 选中边: { 点: bigint; 边组: number[] }[] = [];
	let 总两倍 = 0;
	let 全部并 = 0n;
	for (const e of 极大) 全部并 |= e.点;
	总两倍 += 2 * (n - 位数大(全部并));

	const 访问 = new Uint8Array(极大.length);
	for (let 始 = 0; 始 < 极大.length; 始++) {
		if (访问[始]) continue;
		const 队列 = [始];
		访问[始] = 1;
		const 块边: 锚定超边大[] = [];
		let 块点 = 0n;
		while (队列.length) {
			const u = 队列.pop();
			if (u === undefined) break;
			const eu = 极大[u];
			块边.push({ 点: eu.点, 触锚: false, 编号: u });
			块点 |= eu.点;
			for (let v = 0; v < 极大.length; v++) {
				if (!访问[v] && (eu.点 & 极大[v].点) !== 0n) {
					访问[v] = 1;
					队列.push(v);
				}
			}
		}
		const 解 = 求解连通分量大(块点, 块边, true);
		总两倍 += 解.代价;
		for (const e of 解.选中) {
			if (e.编号 !== undefined) 选中边.push(极大[e.编号]);
		}
	}

	const 父 = Array.from({ length: n }, (_, i) => i);
	for (const e of 选中边) {
		let 首 = -1;
		for (let i = 0; i < n; i++) {
			if ((e.点 & (1n << BigInt(i))) === 0n) continue;
			if (首 === -1) 首 = 找并查集根(父, i);
			else 父[找并查集根(父, i)] = 首;
		}
	}

	const 族点 = new Map<number, number[]>();
	const 族边 = new Map<number, { 点: bigint; 边组: number[] }[]>();
	for (let i = 0; i < n; i++) {
		const 根 = 找并查集根(父, i);
		const 列表 = 族点.get(根);
		if (列表) 列表.push(i);
		else 族点.set(根, [i]);
	}
	for (const e of 选中边) {
		let 根 = -1;
		for (let i = 0; i < n; i++) {
			if ((e.点 & (1n << BigInt(i))) !== 0n) {
				根 = 找并查集根(父, i);
				break;
			}
		}
		if (根 === -1) continue;
		const 列表 = 族边.get(根);
		if (列表) 列表.push(e);
		else 族边.set(根, [e]);
	}

	const 分组: 小集合必选分组[] = [];
	let 校验两倍 = 0;
	for (const [根, 点列表] of 族点) {
		const 边列表 = 族边.get(根) ?? [];
		const 两倍 = 边列表.length ? 1 + 边列表.length : 2;
		校验两倍 += 两倍;
		const 固定单笔 =
			点列表.length === 1 && 布局根[视觉根[点列表[0]]].fixed_key !== undefined;
		const 超边: 小集合必选超边[] = 边列表.map(({ 点, 边组 }) => {
			const 覆盖点: string[] = [];
			for (let i = 0; i < n; i++) {
				if ((点 & (1n << BigInt(i))) !== 0n) 覆盖点.push(视觉名(i));
			}
			const 原边 = 边组.map((e) =>
				data.视觉超边[e].map((r) => data.根[r].名称),
			);
			return { 原边, 视觉根: 覆盖点 };
		});
		分组.push({
			组数: 两倍 / 2,
			固定单笔,
			视觉点: 点列表.map(视觉名),
			超边,
		});
	}
	if (校验两倍 !== 总两倍) {
		throw Error(`小集合必选组数分解校验失败：${校验两倍} !== ${总两倍}`);
	}

	return {
		总组数: 总两倍 / 2,
		上限: SMALL_GROUP_LIMIT,
		根数,
		根数上限: SMALL_ROOT_LIMIT,
		视觉根数: n,
		分组,
	};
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
	const 词 = 输入.words.map(({ word: 词, initials: 声母, frequency: 频数 }) => {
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
			if (声 === "0") 零声位 |= 位;
			else if (大集合键.includes(声)) 底码 |= 位 * 键号(声);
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

export function 是声母锚点(项: 布局 | undefined, 零声母: number): boolean {
	return (
		项 !== undefined &&
		(项.类别 === "声" || (项.类别 === "归并" && 项.目标 === 零声母))
	);
}

export function 取键名组(
	数据: FeihuaData,
	安排: number[],
	键: Uint8Array,
	零声键: number,
	r: number,
): number[] | null {
	if (r < 0 || r >= 数据.输入.roots.length) return null;
	const 位 = 键[r];
	if ((数据.键名声[r] || 零声键) !== 位) return null;
	if (位 < 大集合键码[0] || 位 > 大集合键码[大集合键码.length - 1]) return null;
	if (!是声母锚点(数据.根[r].空间[安排[r]], 数据.零声母)) return null;
	return [r];
}

export function 强归并组合法(组: number[], 键: Uint8Array): boolean {
	let 键位 = 0;
	for (const r of 组) {
		const k = 键[r];
		if (!k) continue;
		if (键位 && 键位 !== k) return false;
		键位 = k;
	}
	return true;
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
	return (
		r < 数据.输入.roots.length &&
		键[r] !== 0 &&
		!是小集合(键[r]) &&
		数据.根[r].空间[安排[r]].类别 === "键"
	);
}

export function 键域包含(域: 键域, 键: number): boolean {
	if (键 === 0) return false;
	if (域 === "same_stroke") return 键 >= 6 && 键 <= 8;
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
	same_key_groups: number[][];
	same_zone_groups: number[][];
	hyperedges: number[][];
	zero_initial: number;
	same_stroke_roots: [number, number, number] | null;
	local_constraints: number[][][];
	extended_constraints: number[][];
	roots: Array<{
		name: string;
		domain: 键域;
		optional: boolean;
		weight: number;
		fixed_key?: string;
		anchors: string[];
		key_name_initial?: string;
	}>;
	components: Array<{
		splits: number[][];
		split_priorities: number[];
	}>;
	chars: Array<{
		initials: string[];
		frequency: number;
		whole?: number;
		root?: number;
		sources?: Array<{ root: number } | { component: number; index: number }>;
	}>;
};

function 编号表(名称: string[]) {
	const 表 = new Map(名称.map((名, i) => [名, i]));
	if (表.size !== 名称.length) throw Error("输入含重复 ID");
	return (名: string) => {
		const i = 表.get(名);
		if (i === undefined) throw Error(`未知引用：${名}`);
		return i;
	};
}

// 求解与评分使用紧凑索引。冻结文件采用声明式精简结构。
function 索引化输入(
	输入: 飞花输入,
	冻结: 飞花输入,
	声键: Record<string, string>,
): 索引输入 {
	if (
		!Array.isArray(输入.same_key_groups) ||
		!Array.isArray(输入.same_zone_groups) ||
		!Array.isArray(输入.hyperedges)
	)
		throw Error(
			"缺少 same_key_groups / same_zone_groups / hyperedges，请重新生成冻结输入",
		);
	const 字根表 = new Map(输入.roots.map((根) => [根.id, 根]));
	const 有效声母 = new Set([...Object.keys(声键), "0"]);
	for (const {
		id,
		domain,
		optional,
		fixed_key,
		weight,
		anchors,
		key_name_initial,
	} of 输入.roots) {
		if (typeof id !== "string" || !/^(?:[0-9a-f]{5}|[1-5])$/.test(id))
			throw Error(`无效字根 ID：${id}`);
		if (!["small", "same_stroke", "complement", "full"].includes(domain))
			throw Error(`字根键域无效：${id}`);
		if (optional !== undefined && typeof optional !== "boolean")
			throw Error(`字根 optional 标记无效：${id}`);
		if (weight !== undefined && (!Number.isSafeInteger(weight) || weight < 1))
			throw Error(`字根 weight 无效：${id}`);
		if (fixed_key !== undefined) {
			if (
				typeof fixed_key !== "string" ||
				fixed_key.length !== 1 ||
				!键域包含(domain, 键号(fixed_key)) ||
				optional ||
				anchors?.length ||
				key_name_initial !== undefined
			)
				throw Error(`固定单键字根定义无效：${id}`);
		}
		if (anchors !== undefined) {
			if (
				!Array.isArray(anchors) ||
				new Set(anchors).size !== anchors.length ||
				anchors.some((s) => typeof s !== "string" || !有效声母.has(s))
			)
				throw Error(`字根声母锚点无效：${id}`);
		}
		if (key_name_initial !== undefined) {
			if (
				typeof key_name_initial !== "string" ||
				!有效声母.has(key_name_initial) ||
				domain === "small" ||
				domain === "same_stroke" ||
				!anchors?.includes(key_name_initial)
			)
				throw Error(`字根键名声母定义无效：${id}`);
		}
	}
	for (const 件 of 输入.components) {
		if (typeof 件.id !== "string" || !/^[0-9a-f]{5}$/.test(件.id))
			throw Error(`无效部件 ID：${件.id}`);
		const 单根 = 件.splits.find((分) => 分.length === 1);
		if (单根) {
			const 根 = 字根表.get(单根[0]);
			if (
				(根?.domain === "small" || 根?.domain === "same_stroke") &&
				!根.optional &&
				件.extended_splits?.length
			)
				throw Error(`部件 ${件.id} 必须整件取根并重复根键，请重新生成冻结输入`);
		}
	}
	const 根号 = 编号表(输入.roots.map((r) => r.id));
	const 件号 = 编号表(输入.components.map((c) => c.id));
	const roots = 输入.roots.map(
		({
			id,
			domain,
			optional,
			weight,
			fixed_key,
			anchors,
			key_name_initial,
		}) => ({
			name: /^[0-9a-f]{5}$/.test(id) ? `字形-${id}` : id,
			domain,
			optional: !!optional,
			weight: weight ?? 1,
			...(fixed_key !== undefined ? { fixed_key } : {}),
			anchors: anchors ?? [],
			...(key_name_initial !== undefined ? { key_name_initial } : {}),
		}),
	);
	const zero_initial = roots.length;
	const 归并顺序 = [
		zero_initial,
		...Array.from({ length: zero_initial }, (_, i) => i),
	];
	const 起点: number[] = [];
	let 总数 = 0;
	const components = 输入.components.map(({ splits, split_priorities }) => {
		起点.push(总数);
		总数 += splits.length;
		return {
			splits: splits.map((分) => 分.map(根号)),
			split_priorities,
		};
	});
	const 索引根组 = (组列表: string[][], 标签: string) =>
		组列表.map((成员) => {
			if (!Array.isArray(成员) || 成员.length < 2)
				throw Error(`${标签} 至少含两个成员`);
			const 索引 = 成员.map(根号);
			if (new Set(索引).size !== 索引.length) throw Error(`${标签} 含重复成员`);
			return 索引;
		});
	const 已分组 = new Set<string>();
	// 校验 key_name_initial 与冻结 chars 一致。
	const 成字计数 = new Map<string, number>();
	for (const c of 冻结.chars) {
		if (c.root !== undefined)
			成字计数.set(c.root, (成字计数.get(c.root) ?? 0) + 1);
	}
	for (const r of 输入.roots) {
		if (r.key_name_initial === undefined) continue;
		if (成字计数.get(r.id) !== 1)
			throw Error(`键名候选字根 ${r.id} 须唯一对应一个成字`);
		const 字 = 冻结.chars.find((c) => c.root === r.id);
		if (字?.initials.length !== 1 || 字.initials[0] !== r.key_name_initial)
			throw Error(`键名候选字根 ${r.id} 与对应成字声母不符`);
	}
	return {
		same_key_groups: 索引根组(输入.same_key_groups, "same_key_groups"),
		same_zone_groups: 索引根组(输入.same_zone_groups, "same_zone_groups"),
		hyperedges: 索引根组(输入.hyperedges, "hyperedges"),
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
				g.map(({ component: id, split: 分 }) => {
					const i = 件号(id);
					if (
						!Number.isInteger(分) ||
						分 < 0 ||
						分 >= components[i].splits.length
					)
						throw Error(`局部约束拆分下标无效：${id} / ${分}`);
					return 起点[i] + 分;
				}),
			),
		),
		extended_constraints: 输入.extended_constraints.map((members) => {
			if (!Array.isArray(members) || members.length < 2)
				throw Error("extended_constraints 每组至少含两个部件");
			let 首标: string | undefined;
			return members.map((id) => {
				const i = 件号(id);
				const 标 = 唯一扩展首根(输入.components[i]);
				if (
					已分组.has(id) ||
					标 === undefined ||
					(首标 !== undefined && 首标 !== 标)
				)
					throw Error(`部件 ${id} 重复分组或唯一扩展首根不一致`);
				首标 = 标;
				已分组.add(id);
				return i;
			});
		}),
		chars: 输入.chars.map(({ initials, frequency, whole, root, sources }) => {
			if ((whole !== undefined) === (sources !== undefined))
				throw Error("chars 每项须在 whole 与 sources 中二选一");
			return {
				initials,
				frequency,
				...(whole !== undefined ? { whole: 件号(whole) } : {}),
				...(root !== undefined ? { root: 根号(root) } : {}),
				...(sources
					? {
							sources: sources.map(
								(v): { root: number } | { component: number; index: number } =>
									"root" in v
										? { root: 根号(v.root) }
										: { component: 件号(v.component), index: v.index },
							),
						}
					: {}),
			};
		}),
	};
}

function 索引扩展拆法(
	件: 求解部件,
	根号表: ReadonlyMap<string, number>,
	布局根: readonly 求解字根[],
	声键: Record<string, string>,
): 部件数据["扩展拆法"] {
	return (件.extended_splits ?? []).map((项) => {
		if (!Array.isArray(项.rest) || !项.rest.length)
			throw Error(`部件 ${件.id} 的扩展拆分缺少余根`);
		const 余 = 项.rest.map((id) => {
			const r = 根号表.get(id);
			if (r === undefined)
				throw Error(`部件 ${件.id} 扩展拆分含未知余根：${id}`);
			return r;
		});
		if ("root" in 项) {
			const 根 = 根号表.get(项.root);
			if (根 === undefined) throw Error(`未知扩展字根：${项.root}`);
			return { 根, 首声键: 0, 余 };
		}
		if (
			typeof 项.initial !== "string" ||
			(项.initial !== "0" && !Object.hasOwn(声键, 项.initial))
		)
			throw Error(`部件 ${件.id} 的扩展读音首根声母无效：${项.initial}`);
		let 需停用: number | undefined;
		if (项.requires_disabled !== undefined) {
			const r = 根号表.get(项.requires_disabled);
			if (r === undefined || !布局根[r].optional)
				throw Error(
					`部件 ${件.id} 的扩展停用条件无效：${项.requires_disabled}`,
				);
			需停用 = r;
		}
		return {
			根: -1,
			首声键: 项.initial === "0" ? 0 : 键号(声键[项.initial]),
			需停用,
			余,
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
	if (
		!是对象(声键) ||
		Object.keys(声键).length !== Object.keys(默认声键).length ||
		Object.keys(默认声键).some((声) => {
			const 键 = 声键[声];
			return (
				typeof 键 !== "string" || 键.length !== 1 || !大集合键.includes(键)
			);
		})
	)
		throw Error("initial_keys 中的非零声母须完整且位于大集合键域");
	const 取键 = (声: string) => {
		if (声 === "0") return 声;
		if (!Object.hasOwn(声键, 声)) throw Error(`未知声母：${声}`);
		return 声键[声];
	};
	const 输入: 飞花输入 = {
		...冻结,
		words: 冻结.words.map(({ word, initials, frequency }) => ({
			word,
			initials: initials.map(取键),
			frequency,
		})),
		chars: 冻结.chars.map((字) => {
			const { initials, initial_counts } = 字;
			if (
				!Array.isArray(initials) ||
				!initials.length ||
				new Set(initials).size !== initials.length
			)
				throw Error(`声母无效：${字.char}`);
			let 频列: number[];
			if (initials.length === 1) {
				if (initial_counts !== undefined)
					throw Error(`单声母字不应提供 initial_counts：${字.char}`);
				频列 = [1];
			} else {
				if (
					!Array.isArray(initial_counts) ||
					initial_counts.length !== initials.length ||
					initial_counts.some((x) => !Number.isFinite(x) || x < 0) ||
					!Number.isFinite(initial_counts.reduce((和, 频) => 和 + 频, 0))
				)
					throw Error(`声母或频数无效：${字.char}`);
				频列 = initial_counts;
			}
			const 合计 = new Map<string, number>();
			for (const [i, 声] of initials.entries()) {
				const 键 = 取键(声);
				合计.set(键, (合计.get(键) ?? 0) + 频列[i]);
			}
			return {
				...字,
				initials: [...合计.keys()],
				...(合计.size > 1 ? { initial_counts: [...合计.values()] } : {}),
			};
		}),
	};
	const 原始 = 索引化输入(输入, 冻结, 声键);
	const 是索引 = (i: number, 长度: number) =>
		Number.isInteger(i) && i >= 0 && i < 长度;
	if (!原始.roots.length) throw Error("字根列表为空");

	const 布局根数 = 原始.roots.length;
	const 强归并组 = 原始.same_key_groups;
	const 字源强组 = 原始.same_zone_groups;

	if (
		原始.same_stroke_roots !== null &&
		(原始.same_stroke_roots.length !== 3 ||
			new Set(原始.same_stroke_roots).size !== 3 ||
			原始.same_stroke_roots.some(
				(r) => !是索引(r, 布局根数) || 原始.roots[r].domain !== "same_stroke",
			))
	)
		throw Error("同笔主根索引或键域无效");

	const 根列表: 根数据[] = 原始.roots.map((项) => {
		const 空间: 布局[] = [];
		let 固定锚键 = 0;
		let 零声锚点: number | null = null;
		if (项.fixed_key !== undefined) {
			空间.push({ 类别: "键", 键: 键号(项.fixed_key) });
		} else {
			if (项.optional) 空间.push({ 类别: "关闭" });
			const 锚点项: 布局[] = [];
			for (const 声 of 项.anchors) {
				if (声 === "0") {
					零声锚点 = 原始.zero_initial;
					锚点项.push({ 类别: "归并", 目标: 原始.zero_initial });
				} else {
					const 键 = 键号(声键[声]);
					if (是小集合(键)) throw Error(`声母锚点不能位于小集合：${声}`);
					固定锚键 |= 1 << 键;
					锚点项.push({ 类别: "声", 键, 锚点: 声 });
				}
			}
			const 键池 =
				项.domain === "same_stroke"
					? 同笔键
					: 项.domain === "small"
						? 小集合键
						: 项.domain === "complement"
							? 补集合键
							: 键表;
			for (const ch of 键池) {
				空间.push({ 类别: "键", 键: 键号(ch) });
			}
			空间.push(...锚点项);
		}
		return {
			名称: 项.name,
			落键: 项.domain,
			权: 项.weight,
			空间,
			固定锚键,
			零声锚点,
		};
	});
	// 内部附加零声母槽（不出现在解文件的 assignments 中）。
	根列表.push({
		名称: "声-0",
		落键: "complement",
		权: 0,
		空间: [...大集合键].map((ch) => ({ 类别: "键", 键: 键号(ch) })),
		固定锚键: 0,
		零声锚点: null,
	});

	const 视觉超边: number[][] = [];
	const 已见超边 = new Set<string>();
	for (const 成员 of 原始.hyperedges) {
		const 边 = [...成员].sort((a, b) => a - b);
		const 签 = 边.join(",");
		if (已见超边.has(签)) continue;
		已见超边.add(签);
		视觉超边.push(边);
	}
	const 根视觉超边: number[][] = Array.from(
		{ length: 根列表.length },
		() => [],
	);
	for (const [e, 边] of 视觉超边.entries()) {
		for (const r of 边) 根视觉超边[r].push(e);
	}

	const 部件: 部件数据[] = [];
	const 根号表 = new Map(输入.roots.map(({ id }, i) => [id, i]));
	const 整字部件 = new Set(原始.chars.map(({ whole }) => whole));
	const 键名声 = 根列表.map(() => -1);
	for (const [r, 项] of 原始.roots.entries()) {
		if (项.key_name_initial !== undefined) {
			键名声[r] =
				项.key_name_initial === "0" ? 0 : 键号(声键[项.key_name_initial]);
		}
	}
	for (const [i, 件] of 原始.components.entries()) {
		if (
			!件.splits.length ||
			件.splits.some(
				(分, j) =>
					!分.length ||
					(j > 0 && 分.length < 件.splits[j - 1].length) ||
					分.some((r) => !是索引(r, 布局根数)),
			)
		)
			throw Error(`部件 #${部件.length} 的拆分无效或未按根数排序`);
		const 优先级 = 件.split_priorities;
		if (
			!Array.isArray(优先级) ||
			优先级.length !== 件.splits.length ||
			件.splits.some(
				(分, j) =>
					!Number.isSafeInteger(优先级[j]) ||
					优先级[j] < 0 ||
					(j > 0 &&
						(优先级[j] < 优先级[j - 1] ||
							(分.length > 件.splits[j - 1].length &&
								优先级[j] === 优先级[j - 1]))),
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
		if (
			原件.extended_splits !== undefined &&
			(!整字部件.has(i) ||
				!Array.isArray(原件.extended_splits) ||
				!原件.extended_splits.length)
		)
			throw Error(
				`部件 ${原件.id} 的 extended_splits 无效，请重新生成冻结输入`,
			);
		部件.push({
			拆分: 件.splits,
			拆分优先级: 优先级,
			框内拆分,
			扩展拆法: 索引扩展拆法(原件, 根号表, 输入.roots, 声键),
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
		if (i > 0 && frequency > 原始.chars[i - 1].frequency)
			throw Error(`chars 未按 frequency 降序排列：#${i}`);
		return frequency;
	});
	const 总频数 = 频数.reduce((和, 频) => 和 + 频, 0);
	if (!Number.isFinite(总频数) || 总频数 <= 0)
		throw Error("字频总和必须为有限正数");
	const 频序权重 = Float64Array.from(频数, (_, i) => Math.exp(-i / 2000));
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
				if ("root" in 项) {
					if (!是索引(项.root, 布局根数))
						throw Error(`复合体字 #${字序号} 来源索引无效`);
					来源表[k] = { 类别: "根", 根: 项.root };
				} else {
					if (!是索引(项.component, 部件.length) || !是索引(项.index, 3))
						throw Error(`复合体字 #${字序号} 来源索引无效`);
					来源表[k] = { 类别: "部件", 部件: 项.component, 偏移: 项.index };
				}
			}
		}
		// 全零频数也先按原声母均分，再合计同键读音。
		const 原字 = 冻结.chars[字序号];
		const 原频列 = 原字.initial_counts ?? [1];
		const 比例 = new Map<string, number>();
		for (const [i, 占比] of 取声母比例(原频列).entries()) {
			const 键 = 取键(原字.initials[i]);
			比例.set(键, (比例.get(键) ?? 0) + 占比);
		}
		let 固定声键 = 0;
		if (!比例.size) throw Error(`字 #${字序号} 缺少声母`);
		for (const 声 of 比例.keys()) {
			if (声 !== "0") {
				const 键 = 键号(声);
				if (是小集合(键)) throw Error(`声母不能位于小集合：${声}`);
				固定声键 |= 1 << 键;
			}
		}
		for (const [声, 声母占比] of 比例) {
			字列表.push({
				字序号,
				字形根: 字.root ?? 无根,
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
		强归并组,
		字源强组,
		视觉超边,
		根视觉超边,
		归并顺序: 原始.归并顺序,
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

function 安排值(data: FeihuaData, r: number, i: number): string | null {
	const 项 = data.根[r].空间[i];
	if (项.类别 === "关闭") return null;
	if (项.类别 === "键") return 键表[项.键 - 1];
	if (项.类别 === "声") return `@${项.锚点}`;
	return "@0";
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
 * 打破平局，确保大集合键任意整体置换下结果完全一致。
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

		// 按子树最小字序号排序子节点，使合并与浮点累加顺序与大集合键名无关。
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
	const 零声项 = data.根[data.零声母].空间[解.安排[data.零声母]];
	if (零声项?.类别 !== "键") throw Error("零声母须直接落键");
	const initial_keys: Record<string, string> = {
		...data.声键,
		"0": 键表[零声项.键 - 1],
	};
	const assignments: Record<string, string> = {};
	for (const [r, 根] of 输入.roots.entries()) {
		if (根.fixed_key !== undefined) continue;
		const 值 = 安排值(data, r, 解.安排[r]);
		if (值 !== null) assignments[根.id] = 值;
	}
	const key_name_roots: Record<string, string> = {};
	for (const [i, k] of [...大集合键].entries()) {
		const r = 解.键名根[i];
		if (r !== 无根) key_name_roots[k] = 输入.roots[r].id;
	}
	return {
		lambda: 解.简码重码权重,
		initial_keys,
		key_name_roots,
		assignments,
		components: Object.fromEntries(
			输入.components.map((件, i) => [
				件.id,
				{
					split: 解.拆分[i],
					...(解.扩展拆分[i] >= 0 ? { extended_split: 解.扩展拆分[i] } : {}),
				},
			]),
		),
	};
}

function 解析决策(
	解: Record<string, unknown>,
	data: FeihuaData,
	零声键: string,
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
	if (!是对象(解.assignments)) throw Error("assignments 须为 JSON 对象");
	const 键位 = 解.assignments;
	const 可安排根 = new Set(
		输入.roots.filter((r) => r.fixed_key === undefined).map((r) => r.id),
	);
	for (const k of Object.keys(键位)) {
		if (!可安排根.has(k)) throw Error(`assignments 含固定单键或未知字根：${k}`);
	}
	const assignments: number[] = [];
	for (const [r, 根] of 输入.roots.entries()) {
		if (根.fixed_key !== undefined) {
			assignments.push(0);
			continue;
		}
		if (!Object.hasOwn(键位, 根.id)) {
			if (!根.optional) throw Error(`必选字根 ${根.id} 缺少安排`);
			assignments.push(0);
			continue;
		}
		const 值 = 键位[根.id];
		if (typeof 值 !== "string")
			throw Error(`字根 ${根.id} 的安排须为非空字符串（关闭可选根请省略）`);
		const pos = data.根[r].空间.findIndex((_, i) => 安排值(data, r, i) === 值);
		if (pos < 0) throw Error(`字根 ${根.id} 的安排无效：${值}`);
		assignments.push(pos);
	}
	const 零位 = data.根[data.零声母].空间.findIndex(
		(项) => 项.类别 === "键" && 键表[项.键 - 1] === 零声键,
	);
	if (零位 < 0) throw Error('initial_keys["0"] 须指定有效的大集合键');
	assignments.push(零位);

	const 部件 = 表(
		解.components,
		输入.components.map((c) => c.id),
		"components",
	);
	const 根号 = 编号表(输入.roots.map((r) => r.id));
	if (!是对象(解.key_name_roots)) throw Error("key_name_roots 须为 JSON 对象");
	const 键名根 = [...大集合键].map(() => 无根);
	for (const [k, id] of Object.entries(解.key_name_roots)) {
		const 位 = 大集合键.indexOf(k);
		if (位 < 0) throw Error(`key_name_roots 含非大集合键：${k}`);
		if (typeof id !== "string")
			throw Error(`键 ${k} 的键名字根须为字根 ID 字符串`);
		键名根[位] = 根号(id);
	}
	const 扩展拆分: number[] = [];
	const splits: number[] = [];
	for (const [i, 件] of 输入.components.entries()) {
		const 决策 = 部件[件.id];
		if (!是对象(决策)) throw Error(`部件 ${件.id} 缺少拆分`);
		for (const k of Object.keys(决策)) {
			if (k !== "split" && k !== "extended_split")
				throw Error(`部件 ${件.id} 含未知字段：${k}`);
		}
		const 分 = 决策.split;
		if (
			typeof 分 !== "number" ||
			!Number.isInteger(分) ||
			分 < 0 ||
			分 >= 件.splits.length
		)
			throw Error(`部件 ${件.id} 的拆分下标无效`);
		splits.push(分);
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
	}
	return {
		简码重码权重,
		assignments,
		splits,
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
			typeof 零声键 !== "string" ||
			零声键.length !== 1 ||
			!大集合键.includes(零声键)
		)
			throw Error('initial_keys["0"] 须指定零声母的大集合键');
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
		键名根,
		扩展拆分,
	} = 决策;

	for (let i = 0; i < data.根.length; i++) {
		if (!data.根[i].空间[安排[i]])
			return { ok: false, error: `字根 ${data.根[i].名称} 的安排索引越界` };
	}

	const 键 = new Uint8Array(data.根.length);
	for (const r of data.归并顺序) {
		const 根 = data.根[r];
		const 键位 = 取根键(根, 安排[r], 键);
		if (键位 === null) {
			return {
				ok: false,
				error:
					根.空间[安排[r]].类别 === "键"
						? `字根 ${根.名称} 不能直接落在其可用声母锚点的键上`
						: `字根 ${根.名称} 的安排超出允许键域`,
			};
		}
		键[r] = 键位;
	}

	for (const 组 of data.强归并组) {
		if (!强归并组合法(组, 键)) {
			return {
				ok: false,
				error: `强归并组 ${组.map((r) => data.输入.roots[r].id).join("、")} 已启用成员须同键`,
			};
		}
	}

	for (const 组 of data.字源强组) {
		if (!字源强组合法(组, 键)) {
			return {
				ok: false,
				error: `字源强归并组 ${组.map((r) => data.输入.roots[r].id).join("、")} 同集合成员须同键`,
			};
		}
	}

	const 小集合组数 = 计算小集合组数(data, 键);
	const 补集合例外组数 = 计算补集合例外组数(data, 安排, 键);
	let 小集合根数 = 0;
	for (let r = 0; r < data.输入.roots.length; r++) {
		if (是小集合(键[r])) 小集合根数 += data.根[r].权;
	}
	const 零声键 = 键[data.零声母];
	if (new Set([...Object.values(data.声键), 键表[零声键 - 1]]).size !== 20)
		return { ok: false, error: "声母布局须覆盖大集合 20 键" };
	const 键名组: number[][] = [];
	const 直取根 = new Set<number>();
	for (const [i, r] of 键名根.entries()) {
		if (r === 无根) continue;
		const 组 = 取键名组(data, 安排, 键, 零声键, r);
		if (!组 || 键[r] !== 大集合键码[i])
			return {
				ok: false,
				error: `键 ${大集合键[i]} 的键名字根 ${data.输入.roots[r].id} 不符合成字或声母锚点条件`,
			};
		键名组.push(组);
		直取根.add(r);
	}
	for (let r = 0; r < data.输入.roots.length; r++)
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

	const 已选 = new BigUint64Array(data.冲突.字数);
	const 部件码: Array<[number, number, number]> = new Array(data.部件.length);
	for (let 件 = 0; 件 < data.部件.length; 件++) {
		const 部件 = data.部件[件];
		const 选项 = 最优拆分选项(部件, 键);
		if (!选项.length) {
			return { ok: false, error: `部件 #${件} 没有可行拆分` };
		}
		const 分法 = 部件.拆分[拆分[件]];
		if (!分法) return { ok: false, error: `部件 #${件} 拆分索引越界` };
		if (!选项.includes(拆分[件])) {
			return {
				ok: false,
				error: `部件 #${件} 所选拆分不可行或未达到最优拆分优先级`,
			};
		}
		if (
			需扩展拆分.has(件)
				? !可行扩展选项(部件, 键).includes(扩展拆分[件])
				: 扩展拆分[件] !== -1
		)
			return {
				ok: false,
				error: `部件 ${data.输入.components[件].id} 的 extended_split 与直取、可选根启停或根键域不符`,
			};
		const 号 = data.冲突.起点[件] + 拆分[件];
		if (!冲突相容(data.冲突, 号, 已选)) {
			return { ok: false, error: `部件 #${件} 违反跨部件局部拆分一致性` };
		}
		已选[号 >> 6] |= 1n << BigInt(号 & 63);
		部件码[件] = [
			分法.length > 0 ? 键[分法[0]] : 0,
			分法.length > 1 ? 键[分法[1]] : 0,
			分法.length > 2 ? 键[分法[2]] : 0,
		];
	}

	for (const 组 of data.扩展约束) {
		let 启用: boolean | undefined;
		let 首件 = -1;
		for (const 件 of 组) {
			if (!需扩展拆分.has(件)) continue;
			const 用扩展 = 扩展拆分[件] >= 0;
			if (启用 === undefined) {
				启用 = 用扩展;
				首件 = 件;
			} else if (用扩展 !== 启用) {
				return {
					ok: false,
					error: `部件 ${data.输入.components[首件].id} 与 ${data.输入.components[件].id} 的扩展首根选取不一致`,
				};
			}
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
			声 = 零声键;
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
			const 扩 = 扩展拆分[字.整字];
			if (扩 >= 0) {
				const 分 = data.部件[字.整字].扩展拆法[扩];
				c0 = 扩展首根键(分, 键, 零声键);
				c1 = 键[分.余[0]];
				if (分.余.length >= 2) c2 = 键[分.余[1]];
			} else {
				const 分法 = data.部件[字.整字].拆分[拆分[字.整字]];
				c0 = 键[分法[0]];
				if (分法.length >= 2) {
					c1 = 键[分法[1]];
					if (分法.length >= 3) c2 = 键[分法[2]];
				} else {
					c1 = c0;
				}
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
			决策: { 简码重码权重, 安排, 拆分, 键名根, 扩展拆分 },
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
		小集合组数 > SMALL_GROUP_LIMIT ||
		小集合根数 > SMALL_ROOT_LIMIT ||
		补集合例外组数 > COMPLEMENT_GROUP_LIMIT
	)
		return `超出固定预算上限：小集合 ${小集合组数}/${SMALL_GROUP_LIMIT} 组、${小集合根数}/${SMALL_ROOT_LIMIT} 根，补集合 ${补集合例外组数}/${COMPLEMENT_GROUP_LIMIT} 组`;
}

/** 独立客观评分入口：固定硬上限（小集合≤50组、小集合≤150根、补集合例外≤30组），不接受外部参数覆盖 */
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
		small_groups: analysis.小集合组数,
		small_roots: analysis.小集合根数,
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
			mapping[根.名称] = { element: `声-${项.锚点}` };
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
