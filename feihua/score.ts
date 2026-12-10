/**
 * 冰雪飞花（feihua）纯净客观评分模块：
 * 仅负责加载只读问题数据（input.json）、核验解文件（solution.json）的全部硬约束，
 * 并从头独立重算简码、选重、码长与预算统计。
 */

import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Solution, SolutionScoreResult } from "libchai-evolve";

const A区键 = "bpmfdtnlgkhjqxzcsryw";
const 键表 = `aoeiuv;/${A区键},.`;
export const A区键码 = [...A区键].map(键号);
export const 无根 = 0xffffffff;

// 固定硬上限，不接受外部参数覆盖
export const B_GROUP_LIMIT = 50;
export const B_ROOT_LIMIT = 150;
export const COMPLEMENT_GROUP_LIMIT = 30;
export const 一级简码码长 = 2;

export type 空间项 = null | string | [string, string];
export type 英文键域 = "small" | "complement" | "full";
export type 求解字根 = { id: string; domain: 英文键域; space: 空间项[] };
export type 求解部件 = {
	id: string;
	candidates: { strokes: string; roots: string[] }[];
	splits: string[][];
	split_priorities: number[];
	word_heads?: { strokes: string; roots: string[]; remainders: number[][] }[];
};
export type 求解来源 = ["root", string] | ["component", string, number];
export type 求解字 = {
	char: string;
	glyph: string;
	initials: string[];
	frequency: number;
	initial_counts?: number[];
	whole?: string;
	sources?: 求解来源[];
};
export type 飞花输入 = {
	merge_classes: { reason: string; members: string[] }[];
	zero_initial: string | null;
	same_stroke_roots: [string, string, string] | null;
	local_constraints: [string, string[]][][][];
	roots: 求解字根[];
	components: 求解部件[];
	chars: 求解字[];
};
type 键域 = "small" | "complement" | "full";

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
	整字拆法: {
		首: number;
		根: number;
		笔数: number;
		余: number[];
		余级: number;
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
	return 选项;
}

/** 不同首根只比较笔数；同一首根内部才比较剩余拆分的优先级。 */
export function 最优整字选项(件: 部件数据, 键: Uint8Array, 选根: number[]) {
	const 选项: number[] = [];
	let 最大 = 0;
	let 首 = -1;
	let 最优余级 = Infinity;
	for (const [i, 分] of 件.整字拆法.entries()) {
		if (分.笔数 < 最大) break;
		if (首 !== 分.首) {
			首 = 分.首;
			最优余级 = Infinity;
		}
		if (
			分.余级 > 最优余级 ||
			!键[分.根] ||
			(!分.余.length && !是小集合(键[分.根]))
		)
			continue;
		if (分.余.every((h) => 选根[h] !== 无根)) {
			选项.push(i);
			最大 = 分.笔数;
			最优余级 = 分.余级;
		}
	}
	return 选项;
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
	声母数: number;
	有零声母: boolean;
	声母占比?: number;
	零声母占比: number;
	字频: number;
	来源: [来源, 来源, 来源];
	整字: number | null;
}

interface 冲突索引 {
	起点: number[];
	掩码: Array<Array<[number, bigint]>>;
	字数: number;
}

export interface FeihuaData {
	输入: 飞花输入;
	零声母: number | null;
	同笔主根: [number, number, number] | null;
	根: 根数据[];
	键名声: number[];
	归并顺序: number[];
	候选: number[][];
	部件: 部件数据[];
	字: 字数据[];
	冲突: 冲突索引;
}

export interface FeihuaDecision {
	安排: number[];
	拆分: number[];
	选根: number[];
	键名根: number[];
	整字拆分: number[];
	重复: number[];
}

export interface FeihuaAnalysis {
	决策: FeihuaDecision;
	直取根: Set<number>;
	键: (string | null)[];
	重码: number;
	平均码长: number;
	小集合组数: number;
	小集合根数: number;
	补集合例外组数: number;
	唯一码数: number;
	有效条目数: number;
	码表行: Array<[number, string]>;
	简码行: Array<[number, string, string]>;
}

export function 取声母比例(频数: readonly number[]) {
	const 总频数 = 频数.reduce((总, 频) => 总 + 频, 0);
	return 频数.map((频) => (总频数 === 0 ? 1 / 频数.length : 频 / 总频数));
}

export function 取条目权重(数据: FeihuaData, 零声键: number) {
	const 字频 = new Float64Array(数据.字.length);
	for (const [i, 字] of 数据.字.entries()) {
		const 合并零声母 = 字.有零声母 && (字.同字声键 & (1 << 零声键)) !== 0;
		if (合并零声母 && 字.声 === 0) continue;
		const 占比 =
			字.声母占比 === undefined
				? 1 / (字.声母数 - Number(合并零声母))
				: 字.声母占比 + (合并零声母 && 字.声 === 零声键 ? 字.零声母占比 : 0);
		字频[i] = 字.字频 * 占比;
	}
	return 字频;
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

export function 取键名键(
	数据: FeihuaData,
	r: number,
	项: 布局,
	键: number,
	零声键: number,
) {
	const { 零声母 } = 数据;
	if (r === 零声母 || (数据.键名声[r] || 零声键) !== 键) return 0;
	if (键 < A区键码[0] || 键 > A区键码[A区键码.length - 1]) return 0;
	if (项.类别 === "声" && 项.锚点.startsWith("声-")) return 键;
	if (项.类别 === "归并" && 项.目标 === 零声母) return 键;
	return 0;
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

function 键号(键: string): number {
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
	merge_classes: { reason: string; members: number[] }[];
	zero_initial: number | null;
	same_stroke_roots: [number, number, number] | null;
	local_constraints: number[][][];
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
		initial_counts?: number[];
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
function 索引化输入(输入: 飞花输入): 索引输入 {
	for (const { id, space } of 输入.roots) {
		if (typeof id !== "string" || !/^(?:[0-9a-f]{5}|[1-5]|声-0)$/.test(id))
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
	return {
		merge_classes: 输入.merge_classes.map(({ reason, members }) => ({
			reason,
			members: members.map(根号),
		})),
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
		chars: 输入.chars.map(
			({ initials, frequency, initial_counts, whole, sources }) => ({
				initials,
				frequency,
				initial_counts,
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
			}),
		),
	};
}

/** 将整字首根及余笔精确覆盖编为局部选择号，独立按笔数核定优先级。 */
function 索引整字拆法(
	件: 求解部件,
	起点: number,
	根号: ReadonlyMap<string, number>,
) {
	const 拆法: 部件数据["整字拆法"] = [];
	if (!件.word_heads) return 拆法;
	const 笔位 = 件.candidates.map(({ strokes }) =>
		strokes.split(",").map(Number),
	);
	const 末笔 = Math.max(...笔位.flat());
	const 比较余分 = (甲: number[], 乙: number[]) => {
		if (甲.length !== 乙.length) return 甲.length - 乙.length;
		for (let i = 0; i < 甲.length; i++) {
			const 差 = 笔位[乙[i]].length - 笔位[甲[i]].length;
			if (差) return 差;
		}
		return 0;
	};
	for (const [首, 候] of 件.word_heads.entries()) {
		const 首笔位 = 候.strokes.split(",").map(Number);
		if (!首笔位.includes(1) && !首笔位.includes(末笔))
			throw Error(`部件 ${件.id} 的首根须含首笔或末笔`);
		const 匹配根 = 候.roots.map((id) => {
			const r = 根号.get(id);
			if (r === undefined) throw Error(`未知整字第二码字根：${id}`);
			return r;
		});
		for (const 分 of 候.remainders) {
			const 覆盖 = [...首笔位];
			let 前首笔 = 0;
			for (const h of 分) {
				if (!Number.isInteger(h) || !笔位[h] || 笔位[h][0] <= 前首笔)
					throw Error(`部件 ${件.id} 的余笔候选越界或未按首笔排列`);
				覆盖.push(...笔位[h]);
				前首笔 = 笔位[h][0];
			}
			if (
				覆盖.length !== 末笔 ||
				覆盖.sort((a, b) => a - b).some((p, i) => p !== i + 1)
			)
				throw Error(`部件 ${件.id} 的整字拆分未恰好覆盖所有笔画`);
		}
		const 余分 = 候.remainders.slice().sort(比较余分);
		let 余级 = 0;
		for (const [i, 分] of 余分.entries()) {
			if (i && 比较余分(余分[i - 1], 分)) 余级++;
			const 余 = 分.map((h) => 起点 + h);
			for (const 根 of 匹配根)
				拆法.push({ 首, 根, 笔数: 首笔位.length, 余, 余级 });
		}
	}
	return 拆法.sort((a, b) => b.笔数 - a.笔数 || a.首 - b.首 || a.余级 - b.余级);
}

/** 加载冻结输入（可传 input.json 路径或包含 input.json 的目录路径） */
export function loadData(inputPathOrDir: string): FeihuaData {
	const 路径 = statSync(inputPathOrDir).isDirectory()
		? join(inputPathOrDir, "input.json")
		: inputPathOrDir;
	const 输入: 飞花输入 = JSON.parse(readFileSync(路径, "utf8"));
	if (!是对象(输入) || Object.hasOwn(输入, "version"))
		throw Error("请用当前预处理程序生成无版本号的飞花输入");
	const 原始 = 索引化输入(输入);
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

	const 共享安排 = 原始.roots.map(({ space }, r) => {
		const 启用 = space.filter((v) => v !== null);
		const [t] = 启用;
		return 启用.length === 1 && typeof t === "number" && t !== 原始.zero_initial
			? t
			: r;
	});
	for (const [类号, { reason, members }] of 原始.merge_classes.entries()) {
		if (
			members.some(
				(r) => !是索引(r, 根列表.length) || r === 原始.zero_initial,
			) ||
			members.length < 2 ||
			new Set(members).size !== members.length
		)
			throw Error("无效归并成员");
		const 组 = [...new Set(members.map((r) => 共享安排[r]))].sort(
			(a, b) => a - b,
		);
		if (
			!["认同", "字源", "同笔重复", "整体轮廓一致", "笔画按类一致"].includes(
				reason,
			)
		)
			throw Error("归并类原因缺失或成员重复");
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
	const 整字部件 = new Set(原始.chars.map(({ whole }) => whole));
	const 键名声 = 根列表.map(() => -1);
	const 已见字根 = new Set<number>();
	for (const { glyph, initials } of 输入.chars) {
		const r = 根号表.get(glyph);
		if (r === undefined) continue;
		键名声[r] =
			已见字根.has(r) || initials.length !== 1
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
		const 首根表 = 原件.word_heads;
		if (整字部件.has(i) !== Array.isArray(首根表))
			throw Error(`部件 ${原件.id} 的 word_heads 缺失或多余`);
		部件.push({
			候选起点: 起点,
			拆分: 件.splits.map((分法) => 分法.map((j) => 起点 + j)),
			拆分优先级: 优先级,
			整字拆法: 索引整字拆法(原件, 起点, 根号表),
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
		const 声母 = new Set(字.initials);
		const 声母频数 = 字.initial_counts;
		const 比例 = new Map<string, number>();
		if (声母频数 !== undefined) {
			if (
				!Array.isArray(声母频数) ||
				声母频数.length !== 声母.size ||
				字.initials.length !== 声母.size ||
				声母频数.some((频) => !Number.isFinite(频) || 频 < 0) ||
				!Number.isFinite(声母频数.reduce((总, 频) => 总 + 频, 0))
			)
				throw Error(
					`字 #${字序号} 的声母频数须与不同声母逐项对应，且为非负有限数`,
				);
			for (const [i, 占比] of 取声母比例(声母频数).entries())
				比例.set(字.initials[i], 占比);
		}
		let 固定声键 = 0;
		if (!声母.size) throw Error(`字 #${字序号} 缺少声母`);
		for (const 声 of 声母) {
			if (声 === "0") {
				if (原始.zero_initial === null) throw Error("缺少零声母决策");
			} else {
				const 键 = 键号(声);
				if (是小集合(键)) throw Error(`声母不能位于 B：${声}`);
				固定声键 |= 1 << 键;
			}
		}
		for (const 声 of 声母) {
			字列表.push({
				字序号,
				字形根: 根号表.get(输入.chars[字序号].glyph) ?? 无根,
				声: 声 === "0" ? 0 : 键号(声),
				同字声键: 固定声键,
				声母数: 声母.size,
				有零声母: 声母.has("0"),
				声母占比: 比例.get(声),
				零声母占比: 比例.get("0") ?? 0,
				字频: 频数[字序号] / 总频数,
				来源: 来源表,
				整字,
			});
		}
	}
	if (!字列表.length) throw Error("输入没有可编码字");

	return {
		输入,
		零声母: 原始.zero_initial,
		同笔主根: 原始.same_stroke_roots,
		根: 根列表,
		键名声,
		归并顺序: 原始.归并顺序,
		候选,
		部件,
		字: 字列表,
		冲突,
	};
}

/** 核验单个解文件（solution.json）并计算精确重码、组数、根数与完整码表 */
export function analyzeSolution(
	solutionPath: string,
	data: FeihuaData,
): { ok: true; analysis: FeihuaAnalysis } | { ok: false; error: string } {
	let 文本: string;
	try {
		文本 = readFileSync(solutionPath, "utf8");
	} catch {
		return { ok: false, error: `未找到或无法读取解文件：${solutionPath}` };
	}

	let 解析: unknown;
	try {
		解析 = JSON.parse(文本);
	} catch (错误) {
		return {
			ok: false,
			error: `解文件 JSON 解析失败：${错误 instanceof Error ? 错误.message : String(错误)}`,
		};
	}

	const 结果 = 分析解值(解析, data);
	if (!结果.ok) return 结果;
	const error = 预算错误(结果.analysis);
	return error ? { ok: false, error } : 结果;
}

function 安排值(data: FeihuaData, 输入: 飞花输入, r: number, i: number) {
	const 项 = data.根[r].空间[i];
	if (项.类别 !== "归并" || 项.同组 === undefined)
		return 输入.roots[r].space[i];
	const 类 = 输入.merge_classes[项.同组];
	return { merge: 输入.roots[项.目标].id, class: [类.reason, 类.members[0]] };
}

function 整字拆分值(数据: FeihuaData, 件: number, i: number) {
	const { 首, 根, 余 } = 数据.部件[件].整字拆法[i];
	return [
		首,
		数据.输入.roots[根].id,
		...余.map((h) => h - 数据.部件[件].候选起点),
	];
}

export function 导出解(data: FeihuaData, 解: FeihuaDecision, 简长?: number[]) {
	const 输入 = data.输入;
	return {
		key_name_roots: Object.fromEntries(
			[...A区键].map((k, i) => [k, 输入.roots[解.键名根[i]].id]),
		),
		assignments: Object.fromEntries(
			输入.roots.map(({ id }, r) => [id, 安排值(data, 输入, r, 解.安排[r])]),
		),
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
					repeat: 解.重复[i],
					...(解.整字拆分[i] >= 0
						? { word_split: 整字拆分值(data, i, 解.整字拆分[i]) }
						: {}),
				},
			]),
		),
		short_lengths: 简长?.flatMap((length, i) => {
			if (!length) return [];
			const { 声, 字序号 } = data.字[i];
			const { char, glyph } = 输入.chars[字序号];
			return [{ char, glyph, initial: 声 === 0 ? "0" : 键表[声 - 1], length }];
		}),
	};
}

function 解析决策(解: Record<string, unknown>, data: FeihuaData) {
	const 输入 = data.输入;
	const 表 = (值: unknown, 名称: string[], 标签: string) => {
		if (
			!是对象(值) ||
			Object.keys(值).length !== 名称.length ||
			名称.some((k) => !Object.hasOwn(值, k))
		)
			throw Error(`${标签} 缺少成员或含未知成员`);
		return 值;
	};
	const 键位 = 表(
		解.assignments,
		输入.roots.map((r) => r.id),
		"assignments",
	);
	const 同值 = (a: unknown, b: unknown) =>
		JSON.stringify(a) === JSON.stringify(b);
	const assignments = 输入.roots.map(({ id }, r) => {
		const 值 = 键位[id];
		const pos = data.根[r].空间.findIndex((_, i) => {
			const v = 安排值(data, 输入, r, i);
			if (是对象(v))
				return 是对象(值) && v.merge === 值.merge && 同值(v.class, 值.class);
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
		if (typeof id !== "string") throw Error(`键 ${k} 缺少键名字根 ID`);
		return 根号(id);
	});
	const 整字拆分: number[] = [];
	const splits: number[] = [],
		selected_roots: number[] = [],
		repeats: number[] = [];
	for (const [i, 件] of 输入.components.entries()) {
		const 决策 = 部件[件.id];
		if (!是对象(决策)) throw Error(`部件 ${件.id} 缺少拆分`);
		const 分 = 件.splits.findIndex((s) => 同值(s, 决策.split));
		if (分 < 0) throw Error(`部件 ${件.id} 的拆分无效`);
		splits.push(分);
		if (typeof 决策.repeat !== "number" || ![1, 2, 3].includes(决策.repeat))
			throw Error(`部件 ${件.id} 的重复次数须为 1 至 3`);
		if ("whole_root" in 决策)
			throw Error(`部件 ${件.id} 含已移除的 whole_root`);
		repeats.push(决策.repeat);
		let 整分 = -1;
		if (决策.word_split !== undefined) {
			整分 = data.部件[i].整字拆法.findIndex((_, j) =>
				同值(整字拆分值(data, i, j), 决策.word_split),
			);
			if (整分 < 0) throw Error(`部件 ${件.id} 的 word_split 无效`);
		}
		整字拆分.push(整分);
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
	const short_lengths = new Array<number>(data.字.length).fill(0);
	if (解.short_lengths !== undefined) {
		if (!Array.isArray(解.short_lengths))
			throw Error("short_lengths 须为简码记录列表");
		const 读音号 = 编号表(
			data.字.map(({ 声, 字序号 }) => {
				const { char, glyph } = 输入.chars[字序号];
				return JSON.stringify([char, glyph, 声 === 0 ? "0" : 键表[声 - 1]]);
			}),
		);
		for (const 项 of 解.short_lengths) {
			if (
				!是对象(项) ||
				typeof 项.length !== "number" ||
				![1, 2, 3].includes(项.length)
			)
				throw Error("简码长度须为 1 至 3");
			const i = 读音号(JSON.stringify([项.char, 项.glyph, 项.initial]));
			if (short_lengths[i]) throw Error("简码记录重复");
			short_lengths[i] = 项.length;
		}
	}
	return {
		assignments,
		splits,
		selected_roots,
		repeats,
		short_lengths,
		键名根,
		整字拆分,
	};
}

function 分析解值(
	解析: unknown,
	data: FeihuaData,
): { ok: true; analysis: FeihuaAnalysis } | { ok: false; error: string } {
	if (!是对象(解析)) return { ok: false, error: "解文件顶层必须是 JSON 对象" };
	let 决策: ReturnType<typeof 解析决策>;
	try {
		决策 = 解析决策(解析, data);
	} catch (e) {
		return { ok: false, error: e instanceof Error ? e.message : String(e) };
	}
	const {
		assignments: 安排,
		splits: 拆分,
		selected_roots: 选根,
		repeats: 重复,
		short_lengths: 简长,
		键名根,
		整字拆分,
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

	const 小集合根数 = 键.reduce((总, k) => 总 + Number(是小集合(k)), 0);
	const 零声键 = data.零声母 === null ? 0 : 键[data.零声母];
	for (const [i, r] of 键名根.entries()) {
		if (
			取键名键(data, r, data.根[r].空间[安排[r]], 键[r], 零声键) !== A区键码[i]
		)
			return {
				ok: false,
				error: `键 ${A区键[i]} 的键名字根 ${data.输入.roots[r].id} 不符合成字、声母或直接归并条件`,
			};
	}
	const 直取根 = new Set(键名根);
	for (let r = 0; r < 键.length; r++)
		if (是无理根(data, 安排, 键, r)) 直取根.add(r);
	const 需整字拆分 = new Set(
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
			需整字拆分.has(件)
				? !最优整字选项(数据, 键, 选根).includes(整字拆分[件])
				: 整字拆分[件] !== -1
		)
			return {
				ok: false,
				error: `部件 ${data.输入.components[件].id} 的 word_split 与整字直取、最大首根或最优剩余拆分不符`,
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

	const 全码集 = new Set<number>();
	const 全码 = new Uint32Array(data.字.length);
	const 码表行: Array<[number, string]> = [];
	let 有效条目数 = 0;
	const 字频 = 取条目权重(data, data.零声母 === null ? 0 : 键[data.零声母]);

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
			const { 根, 余 } = data.部件[字.整字].整字拆法[整字拆分[字.整字]];
			c0 = 键[根];
			if (余.length) {
				c1 = 键[选根[余[0]]];
				if (余.length >= 2) c2 = 键[选根[余[1]]];
			} else {
				if (重复[字.整字] >= 2) c1 = c0;
				if (重复[字.整字] >= 3) c2 = c0;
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

	const 实际码集 = new Set<number>();
	const 选重码集 = new Set<number>();
	const 简码行: FeihuaAnalysis["简码行"] = [];
	let 平均码长 = 0;
	for (const [i, 字] of data.字.entries()) {
		const 码 = 全码[i];
		const 全长 = 码长(码);
		const 长 = 简长[i];
		let 实际码 = 码;
		if (长 !== 0) {
			if (长 > 3 || 长 >= 全长)
				return {
					ok: false,
					error: `short_lengths[${i}] 必须为 0 或严格短于全码的 1–3`,
				};
			const 简码 = 码 & ((1 << (5 * 长)) - 1);
			if (全码集.has(简码) || 实际码集.has(简码))
				return {
					ok: false,
					error: `short_lengths[${i}] 的简码 ${码字符串(简码)} 与全码或另一简码冲突`,
				};
			实际码 = 简码;
			简码行.push([字.字序号, 码字符串(码), 码字符串(简码)]);
		}
		if (!码) continue;
		实际码集.add(实际码);
		const 选重码 = 长 === 1 || 长 === 2 ? 实际码 : 码;
		选重码集.add(选重码);
		平均码长 += 字频[i] * (长 === 1 ? 一级简码码长 : 码长(实际码));
	}

	return {
		ok: true,
		analysis: {
			决策: { 安排, 拆分, 选根, 重复, 键名根, 整字拆分 },
			直取根,
			键: Array.from(键, (位) => (位 === 0 ? null : 键表[位 - 1])),
			重码: 有效条目数 - 选重码集.size,
			平均码长,
			小集合组数,
			小集合根数,
			补集合例外组数,
			唯一码数: 实际码集.size,
			有效条目数,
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
		average_code_length: analysis.平均码长,
		total_collisions: analysis.重码,
	};
	const metrics = {
		b_groups: analysis.小集合组数,
		b_roots: analysis.小集合根数,
		complement_groups: analysis.补集合例外组数,
		unique_codes: analysis.唯一码数,
		total_entries: analysis.有效条目数,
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
	数据 ??= loadData(join(import.meta.dirname, "data"));
	return score(solution, 数据);
}

function 主程序() {
	const 用法 =
		"用法：bun feihua/score.ts <solution.json> [--input output/feihua/input.json]";
	const argv = process.argv.slice(2);
	if (argv.includes("--help") || argv.includes("-h")) {
		console.log(用法);
		process.exit(0);
	}
	let 输入路径 = "output/feihua/input.json";
	let 解路径: string | undefined;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--input" || arg === "--tree-data") {
			输入路径 = argv[++i] ?? "";
		} else if (!arg.startsWith("-") && 解路径 === undefined) {
			解路径 = arg;
		} else {
			console.error(`不支持的参数：${arg}\n${用法}`);
			process.exit(2);
		}
	}
	if (!解路径) {
		console.error(用法);
		process.exit(2);
	}
	const data = loadData(resolve(输入路径));
	let result: SolutionScoreResult;
	try {
		result = score(JSON.parse(readFileSync(解路径, "utf8")), data);
	} catch (错误) {
		result = {
			valid: false,
			error: `无法读取 JSON 解 ${解路径}：${String(错误)}`,
		};
	}
	console.log(JSON.stringify(result, null, 2));
	process.exit(result.valid ? 0 : 1);
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	主程序();
}
