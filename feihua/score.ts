/**
 * 冰雪飞花（feihua）纯净客观评分模块：
 * 仅负责加载只读问题数据（input.json）、核验解文件（solution.json）的全部硬约束，
 * 并从头独立重算简码、选重、码长与预算统计。
 */

import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Solution, SolutionScoreResult } from "libchai-evolve";

const 键表 = "aoeiuv;/bpmfdtnlgkhjqxzcsryw,.";
export const 无根 = 0xffffffff;

// 固定硬上限，不接受外部参数覆盖
export const B_GROUP_LIMIT = 50;
export const B_ROOT_LIMIT = 150;
export const COMPLEMENT_GROUP_LIMIT = 30;
export const 默认码长系数 = 0.006;

type 键域 = "small" | "complement" | "full";

type 布局 =
	| { 类别: "关闭" }
	| { 类别: "键"; 键: number }
	| { 类别: "声"; 键: number; 锚点: string }
	| { 类别: "归并"; 目标: number };

interface 根数据 {
	名称: string;
	落键: 键域;
	空间: 布局[];
}

interface 部件数据 {
	候选起点: number;
	拆分: number[][];
	拆分优先级: number[];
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

type 来源 =
	| { 类别: "空" }
	| { 类别: "根"; 根: number }
	| { 类别: "部件"; 部件: number; 偏移: number };

interface 字数据 {
	字序号: number;
	声: number;
	同字声键: number;
	声母数: number;
	有零声母: boolean;
	频序: number;
	频序权重: number;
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
	零声母: number | null;
	同笔主根: [number, number, number] | null;
	根: 根数据[];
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
	重复: number[];
}

export interface FeihuaAnalysis {
	决策: FeihuaDecision;
	键: Uint8Array;
	重码: number;
	字频序加权选重率: number;
	字频加权选重率: number;
	平均码长: number;
	小集合组数: number;
	小集合根数: number;
	补集合例外组数: number;
	唯一码数: number;
	有效条目数: number;
	码表行: Array<[number, string]>;
	简码行: Array<[number, string, string]>;
}

export function 取条目权重(数据: FeihuaData, 零声键: number) {
	const 字频 = new Float64Array(数据.字.length);
	const 频序 = new Float64Array(数据.字.length);
	for (const [i, 字] of 数据.字.entries()) {
		const 合并零声母 = 字.有零声母 && (字.同字声键 & (1 << 零声键)) !== 0;
		const 数量 = 字.声母数 - Number(合并零声母);
		字频[i] = 字.字频 / 数量;
		频序[i] = 字.频序权重 / 数量;
	}
	return { 字频, 频序 };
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

/** 加载冻结输入（可传 input.json 路径或包含 input.json 的目录路径） */
export function loadData(inputPathOrDir: string): FeihuaData {
	const 路径 = statSync(inputPathOrDir).isDirectory()
		? join(inputPathOrDir, "input.json")
		: inputPathOrDir;
	const 原始 = JSON.parse(readFileSync(路径, "utf8")) as {
		version: number;
		split_axiom?: "unit";
		prefer_large_roots?: boolean;
		merge_order: number[];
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
			split_priorities?: number[];
		}>;
		chars: Array<{
			initials: string[];
			frequency?: number;
			whole?: number;
			sources?: Array<["root", number] | ["component", number, number]>;
		}>;
	};
	if (原始.version !== 5 && 原始.version !== 6) {
		throw Error(`不支持输入版本 ${原始.version}，请重新运行 preprocess.ts`);
	}
	if (原始.split_axiom !== undefined && 原始.split_axiom !== "unit")
		throw Error("拆分公理无效");
	if (
		原始.prefer_large_roots !== undefined &&
		typeof 原始.prefer_large_roots !== "boolean"
	)
		throw Error("同根数拆分规则无效");
	const 大根优先 = 原始.prefer_large_roots ?? 原始.split_axiom === "unit";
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
		return { 名称: 项.name, 落键: 项.domain, 空间 };
	});

	if (原始.merge_order.length !== 根列表.length) {
		throw Error("归并顺序未覆盖全部字根");
	}
	const 顺位 = new Int32Array(根列表.length).fill(-1);
	for (let i = 0; i < 原始.merge_order.length; i++) {
		const r = 原始.merge_order[i];
		if (!是索引(r, 根列表.length) || 顺位[r] !== -1) {
			throw Error("归并顺序越界或重复");
		}
		顺位[r] = i;
	}
	for (let r = 0; r < 根列表.length; r++) {
		for (const 安排 of 根列表[r].空间) {
			if (
				安排.类别 === "归并" &&
				(!是索引(安排.目标, 根列表.length) || 顺位[安排.目标] >= 顺位[r])
			) {
				throw Error(`归并顺序须先列目标：${根列表[r].名称}`);
			}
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
	for (const 件 of 原始.components) {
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
		const 优先级 = 大根优先
			? 件.split_priorities
			: 件.splits.map((分) => 分.length);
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
		部件.push({
			候选起点: 起点,
			拆分: 件.splits.map((分法) => 分法.map((j) => 起点 + j)),
			拆分优先级: 优先级,
		});
	}

	const 冲突 = 构建冲突索引(
		原始.components.map((件) => 件.splits.length),
		原始.local_constraints,
	);

	const 频数 = 原始.chars.map(({ frequency }, i) => {
		if (原始.version === 5) return 1;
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
	const 频序 = new Uint32Array(频数.length);
	const 排序 = 频数
		.map((_, i) => i)
		.sort((甲, 乙) => 频数[乙] - 频数[甲] || 甲 - 乙);
	for (const [i, 字] of 排序.entries()) 频序[字] = i + 1;
	const 原频序权重 = Float64Array.from(频序, (i) => Math.exp(-i / 1500));
	const 频序总权重 = 原频序权重.reduce((和, 权重) => 和 + 权重, 0);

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
				声: 声 === "0" ? 0 : 键号(声),
				同字声键: 固定声键,
				声母数: 声母.size,
				有零声母: 声母.has("0"),
				频序: 频序[字序号],
				频序权重: 原频序权重[字序号] / 频序总权重,
				字频: 频数[字序号] / 总频数,
				来源: 来源表,
				整字,
			});
		}
	}
	if (!字列表.length) throw Error("输入没有可编码字");

	return {
		零声母: 原始.zero_initial,
		同笔主根: 原始.same_stroke_roots,
		根: 根列表,
		归并顺序: 原始.merge_order,
		候选,
		部件,
		字: 字列表,
		冲突,
	};
}

function 检查整数数组(
	值: unknown,
	期望长度: number,
	名称: string,
): number[] | string {
	if (!Array.isArray(值)) return `解文件缺少数组：${名称}`;
	if (值.length !== 期望长度)
		return `数组 ${名称} 长度不匹配：期望 ${期望长度}，实际 ${值.length}`;
	const 结果: number[] = new Array(期望长度);
	for (let i = 0; i < 期望长度; i++) {
		const 项 = 值[i];
		if (typeof 项 !== "number" || !Number.isSafeInteger(项) || 项 < 0) {
			return `数组 ${名称}[${i}] 不是合法非负整数`;
		}
		结果[i] = 项;
	}
	return 结果;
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

	return 分析解值(解析, data);
}

function 分析解值(
	解析: unknown,
	data: FeihuaData,
): { ok: true; analysis: FeihuaAnalysis } | { ok: false; error: string } {
	if (!是对象(解析)) return { ok: false, error: "解文件顶层必须是 JSON 对象" };
	const 目标 = 是对象(解析.decision) ? 解析.decision : 解析;

	const 安排 = 检查整数数组(目标.assignments, data.根.length, "assignments");
	if (typeof 安排 === "string") return { ok: false, error: 安排 };
	const 拆分 = 检查整数数组(目标.splits, data.部件.length, "splits");
	if (typeof 拆分 === "string") return { ok: false, error: 拆分 };
	const 选根 = 检查整数数组(
		目标.selected_roots,
		data.候选.length,
		"selected_roots",
	);
	if (typeof 选根 === "string") return { ok: false, error: 选根 };
	const 重复 = 检查整数数组(目标.repeats, data.部件.length, "repeats");
	if (typeof 重复 === "string") return { ok: false, error: 重复 };
	const 简长 = Object.hasOwn(目标, "short_lengths")
		? 检查整数数组(目标.short_lengths, data.字.length, "short_lengths")
		: new Array<number>(data.字.length).fill(0);
	if (typeof 简长 === "string") return { ok: false, error: 简长 };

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
	for (const r of data.归并顺序) {
		const 根 = data.根[r];
		const 键位 = 取根键(根, 安排[r], 键);
		if (键位 === null) {
			return {
				ok: false,
				error: `字根 ${根.名称} 的归并目标未启用或超出允许键域`,
			};
		}
		键[r] = 键位;
	}

	let 小集合根数 = 0;
	for (let r = 0; r < 键.length; r++) {
		if (是小集合(键[r])) 小集合根数++;
	}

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
		if (重复[件] < 1 || 重复[件] > 3) {
			return { ok: false, error: `部件 #${件} 重复次数必须为 1–3` };
		}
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

	const 全码首选 = new Map<number, number>();
	const 全码 = new Uint32Array(data.字.length);
	const 码表行: Array<[number, string]> = [];
	let 有效条目数 = 0;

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
		if (字.整字 !== null) {
			const 码 = 部件码[字.整字];
			c0 = 码[0];
			c1 = 码[1];
			c2 = 码[2];
			if (c1 === 0) {
				const 次数 = 重复[字.整字];
				if (次数 >= 2) c1 = c0;
				if (次数 >= 3) c2 = c0;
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
		const 首选 = 全码首选.get(编码);
		if (首选 === undefined || 字.频序 < data.字[首选].频序)
			全码首选.set(编码, i);
		有效条目数++;
		码表行.push([字.字序号, 码字符串(编码)]);
	}

	const 简码集 = new Set<number>();
	const 简码行: FeihuaAnalysis["简码行"] = [];
	const 权重 = 取条目权重(data, data.零声母 === null ? 0 : 键[data.零声母]);
	let 字频序加权选重率 = 0;
	let 字频加权选重率 = 0;
	let 平均码长 = 0;
	for (const [i, 字] of data.字.entries()) {
		const 码 = 全码[i];
		const 全长 = 码长(码);
		const 长 = 简长[i];
		if (长 !== 0) {
			if (长 > 3 || 长 >= 全长)
				return {
					ok: false,
					error: `short_lengths[${i}] 必须为 0 或严格短于全码的 1–3`,
				};
			const 简码 = 码 & ((1 << (5 * 长)) - 1);
			if (全码首选.has(简码) || 简码集.has(简码))
				return {
					ok: false,
					error: `short_lengths[${i}] 的简码 ${码字符串(简码)} 与全码或另一简码冲突`,
				};
			简码集.add(简码);
			简码行.push([字.字序号, 码字符串(码), 码字符串(简码)]);
		}
		if (!码) continue;
		平均码长 += 权重.字频[i] * (长 || 全长);
		if (全码首选.get(码) !== i) {
			字频序加权选重率 += 权重.频序[i];
			字频加权选重率 += 权重.字频[i];
		}
	}

	return {
		ok: true,
		analysis: {
			决策: { 安排, 拆分, 选根, 重复 },
			键,
			重码: 有效条目数 - 全码首选.size,
			字频序加权选重率,
			字频加权选重率,
			平均码长,
			小集合组数,
			小集合根数,
			补集合例外组数,
			唯一码数: 全码首选.size,
			有效条目数,
			码表行,
			简码行,
		},
	};
}

/** 独立客观评分入口：固定硬上限（B≤50组、B≤150根、补集合例外≤30组），不接受外部参数覆盖 */
export function score(
	solution: unknown,
	data: FeihuaData,
): SolutionScoreResult {
	const 结果 = 分析解值(solution, data);
	if (!结果.ok) return { valid: false, error: 结果.error };
	const { analysis } = 结果;

	const metrics: Record<string, number> = {
		total_collisions: analysis.重码,
		rank_weighted_collision_rate: analysis.字频序加权选重率,
		frequency_weighted_collision_rate: analysis.字频加权选重率,
		average_code_length: analysis.平均码长,
		b_groups: analysis.小集合组数,
		b_roots: analysis.小集合根数,
		complement_groups: analysis.补集合例外组数,
		unique_codes: analysis.唯一码数,
		total_entries: analysis.有效条目数,
	};

	const 超标: string[] = [];
	if (analysis.小集合组数 > B_GROUP_LIMIT) {
		超标.push(`B 组数 ${analysis.小集合组数} > ${B_GROUP_LIMIT}`);
	}
	if (analysis.小集合根数 > B_ROOT_LIMIT) {
		超标.push(`B 根数 ${analysis.小集合根数} > ${B_ROOT_LIMIT}`);
	}
	if (analysis.补集合例外组数 > COMPLEMENT_GROUP_LIMIT) {
		超标.push(
			`补集合例外组数 ${analysis.补集合例外组数} > ${COMPLEMENT_GROUP_LIMIT}`,
		);
	}
	if (超标.length > 0) {
		return {
			valid: false,
			metrics,
			error: `超出固定预算上限：${超标.join("，")}`,
		};
	}

	return {
		valid: true,
		objective: analysis.字频序加权选重率 + 默认码长系数 * analysis.平均码长,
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
