import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
	isMainThread,
	parentPort,
	Worker,
	workerData,
} from "node:worker_threads";
import {
	analyzeSolution,
	B_GROUP_LIMIT,
	B_ROOT_LIMIT,
	COMPLEMENT_GROUP_LIMIT,
	type FeihuaData,
	type FeihuaDecision,
	loadData,
	冲突相容,
	取条目权重,
	取根键,
	拼全码,
	无根,
	是小集合,
	最优拆分选项,
	码长,
	键域包含,
	默认码长系数,
} from "./score.ts";

type 来源 = FeihuaData["字"][number]["来源"][number];
type 布局 = FeihuaData["根"][number]["空间"][number];
type 数组 = number[] | Uint8Array | Uint16Array | Uint32Array;
type 修改 = [number, number];

interface 编码指标 {
	重码: number;
	频序选重率: number;
	平均码长: number;
}
interface 指标 extends 编码指标 {
	分数: number;
	小组: number;
	小根: number;
	补组: number;
}
interface 记录 extends 指标 {
	解: FeihuaDecision;
}
type 预算 = Pick<指标, "小组" | "小根" | "补组">;

interface 动作 {
	安排?: 修改[];
	拆分?: 修改;
	选根?: 修改;
	重复?: 修改;
}

const 默认预算: 预算 = {
	小组: B_GROUP_LIMIT,
	小根: B_ROOT_LIMIT,
	补组: COMPLEMENT_GROUP_LIMIT,
};
const 种子步长 = 0x9e3779b97f4a7c15n;
const 进度段数 = 8;
const 退火评分倍率 = 1000;
const 空编码指标 = (): 编码指标 => ({ 重码: 0, 频序选重率: 0, 平均码长: 0 });

class 随机数 {
	private 状态: number;

	constructor(种子: bigint) {
		// 混合 64 位种子后，热循环只用 32 位算术。
		let 值 = BigInt.asUintN(64, 种子 + 种子步长);
		值 = BigInt.asUintN(64, (值 ^ (值 >> 30n)) * 0xbf58476d1ce4e5b9n);
		值 = BigInt.asUintN(64, (值 ^ (值 >> 27n)) * 0x94d049bb133111ebn);
		this.状态 = Number(BigInt.asUintN(32, 值 ^ (值 >> 31n)));
	}

	小数() {
		this.状态 = (this.状态 + 0x6d2b79f5) | 0;
		let 值 = Math.imul(this.状态 ^ (this.状态 >>> 15), this.状态 | 1);
		值 ^= 值 + Math.imul(值 ^ (值 >>> 7), 值 | 61);
		return ((值 ^ (值 >>> 14)) >>> 0) / 0x100000000;
	}

	范围(上限: number) {
		return Math.floor(this.小数() * 上限);
	}

	抽样<T>(选项: readonly T[]): T | undefined {
		return 选项[this.范围(选项.length)];
	}

	洗牌(值: number[]) {
		for (let i = 值.length - 1; i > 0; i--) {
			const j = this.范围(i + 1);
			[值[i], 值[j]] = [值[j], 值[i]];
		}
	}
}

function 复制决策(解: FeihuaDecision): FeihuaDecision {
	return {
		安排: 解.安排.slice(),
		拆分: 解.拆分.slice(),
		选根: 解.选根.slice(),
		重复: 解.重复.slice(),
	};
}

function 超额(指标: 指标, 预算: 预算) {
	return (
		Math.max(0, 指标.小组 - 预算.小组) +
		Math.max(0, 指标.小根 - 预算.小根) +
		Math.max(0, 指标.补组 - 预算.补组)
	);
}

function 同笔合法(数据: FeihuaData, 键: Uint8Array) {
	if (!数据.同笔主根) return true;
	let 掩码 = 0;
	for (const 根 of 数据.同笔主根) 掩码 |= 1 << 键[根];
	return 掩码 === ((1 << 6) | (1 << 7) | (1 << 8));
}

function 切换拆分位(已选: BigUint64Array, 编号: number) {
	已选[编号 >>> 6] ^= 1n << BigInt(编号 & 63);
}

/** 保留未参与此次变更的拆分，在剩余位置回溯最优优先级的相容选项。 */
function 相容拆分(
	数据: FeihuaData,
	菜单: Array<{ 件: number; 选项: number[] }>,
	已选: BigUint64Array,
): Array<修改> | undefined {
	菜单.sort((甲, 乙) => 甲.选项.length - 乙.选项.length);
	const 下标 = new Uint32Array(菜单.length);
	const 选择: 修改[] = [];
	let 层 = 0;
	for (let 步 = 0; 步 <= 菜单.length * 30; 步++) {
		if (层 === 菜单.length) break;
		const { 件, 选项 } = 菜单[层];
		const 分 = 选项[下标[层]++];
		if (分 === undefined) {
			if (层 === 0) break;
			下标[层--] = 0;
			const [旧件, 旧分] = 选择[层];
			选择.pop();
			切换拆分位(已选, 数据.冲突.起点[旧件] + 旧分);
		} else {
			const 编号 = 数据.冲突.起点[件] + 分;
			if (!冲突相容(数据.冲突, 编号, 已选)) continue;
			切换拆分位(已选, 编号);
			选择.push([件, 分]);
			层++;
		}
	}
	for (const [件, 分] of 选择) 切换拆分位(已选, 数据.冲突.起点[件] + 分);
	return 层 === 菜单.length ? 选择 : undefined;
}

class 模型 {
	readonly 权重表 = new Map<number, ReturnType<typeof 取条目权重>>();
	readonly 下游: number[][];
	readonly 顺位: Uint32Array;
	readonly 根候选: number[][];
	readonly 根字: number[][];
	readonly 部件字: number[][];
	readonly 整字: number[][];
	readonly 候选部件: Uint32Array;
	readonly 部件可变根: number[][];
	readonly 可变根: number[] = [];
	readonly 必要根: number[] = [];
	readonly 备选根: number[] = [];
	readonly 联动根: number[][] = [];
	readonly 可重复: number[] = [];
	readonly 可换拆分: number[] = [];
	readonly 可换候选: number[] = [];
	readonly 免费安排: number[][];
	readonly 允许键: number[];
	readonly 拆分部件: Uint32Array;

	constructor(
		readonly 数据: FeihuaData,
		readonly 码长系数: number,
		readonly 不加权: boolean,
	) {
		const { 根, 候选, 部件, 字, 零声母, 归并顺序, 冲突 } = 数据;
		this.下游 = 根.map(() => []);
		this.顺位 = new Uint32Array(根.length);
		this.根候选 = 根.map(() => []);
		this.根字 = 根.map(() => []);
		this.部件字 = 部件.map(() => []);
		this.整字 = 部件.map(() => []);
		this.候选部件 = new Uint32Array(候选.length);
		this.拆分部件 = new Uint32Array(冲突.掩码.length);
		this.允许键 = 根.map(({ 落键, 空间 }) => {
			let 掩码 = 空间[0]?.类别 === "关闭" ? 1 : 0;
			for (let 键 = 1; 键 <= 30; 键++) {
				if (键域包含(落键, 键)) 掩码 |= 1 << 键;
			}
			return 掩码;
		});
		this.免费安排 = 根.map(({ 空间 }, r) => {
			if (空间.length > 1) {
				this.可变根.push(r);
				if (空间[0].类别 === "关闭") this.备选根.push(r);
				else this.必要根.push(r);
			}
			const 免费: number[] = [];
			for (const [i, 项] of 空间.entries()) {
				if (项.类别 === "归并") this.下游[项.目标].push(r);
				if (项.类别 !== "键") 免费.push(i);
			}
			return 免费;
		});
		for (let i = 归并顺序.length - 1; i >= 0; i--) {
			const r = 归并顺序[i];
			this.顺位[r] = i;
			const [项] = 根[r].空间;
			if (根[r].空间.length === 1 && 项.类别 === "归并") {
				this.允许键[项.目标] &= this.允许键[r];
			}
		}
		const 已分组 = new Set<number>();
		const 固定终点 = (r: number) =>
			根[r].空间.length === 1 && ["键", "声"].includes(根[r].空间[0].类别);
		for (const r of this.可变根) {
			if (已分组.has(r)) continue;
			const 组 = new Set([r]);
			for (const p of 组) {
				const 相邻 = [...this.下游[p]];
				for (const 项 of 根[p].空间) {
					if (项.类别 === "归并") 相邻.push(项.目标);
				}
				for (const q of 相邻) if (!固定终点(q)) 组.add(q);
				已分组.add(p);
			}
			const 可变 = [...组].filter((p) => 根[p].空间.length > 1);
			if (可变.length > 1) this.联动根.push(可变);
		}
		this.部件可变根 = 部件.map(({ 候选起点, 拆分 }, 件) => {
			const 可变 = new Set<number>();
			const 终点 = 部件[件 + 1]?.候选起点 ?? 候选.length;
			this.拆分部件.fill(件, 冲突.起点[件], 冲突.起点[件] + 拆分.length);
			if (拆分.length > 1) this.可换拆分.push(件);
			for (let 候 = 候选起点; 候 < 终点; 候++) {
				this.候选部件[候] = 件;
				if (候选[候].length > 1) this.可换候选.push(候);
				for (const r of 候选[候]) {
					this.根候选[r].push(候);
					if (根[r].空间.length > 1) 可变.add(r);
				}
			}
			return [...可变];
		});
		for (const [i, 资料] of 字.entries()) {
			if (资料.声 === 0 && 零声母 !== null) this.根字[零声母].push(i);
			if (资料.整字 !== null) {
				this.整字[资料.整字].push(i);
				this.部件字[资料.整字].push(i);
			}
			for (const 源 of 资料.来源) {
				if (源.类别 === "根") this.根字[源.根].push(i);
				if (源.类别 === "部件") this.部件字[源.部件].push(i);
			}
		}
		for (const [件, 字] of this.整字.entries()) {
			if (字.length) this.可重复.push(件);
		}
	}

	冷启动(随机: 随机数, 尝试: number): FeihuaDecision | undefined {
		const { 数据 } = this;
		const 安排 = new Array<number>(数据.根.length);
		const 键 = new Uint8Array(数据.根.length);
		for (const r of 数据.归并顺序) {
			const 根 = 数据.根[r];
			const 小区优先 = 尝试 % 4 !== 0 && 随机.范围(10) === 0;
			const 启用 = 尝试 % 4 !== 0 && 随机.范围(140) === 0;
			const 备选 = 根.空间[0].类别 === "关闭";
			let 最佳 = Infinity;
			for (const [i, 项] of 根.空间.entries()) {
				const k = 取根键(根, i, 键);
				if (k === null || !(this.允许键[r] & (1 << k))) continue;
				if (
					数据.同笔主根?.includes(r) &&
					(k < 6 || k > 8 || 数据.同笔主根.some((p) => p !== r && 键[p] === k))
				)
					continue;
				const 分 =
					8 * Number(备选 && (k !== 0) !== 启用) +
					4 * Number(k !== 0 && 是小集合(k) !== 小区优先) +
					2 * Number(项.类别 === "键") +
					随机.小数();
				if (分 >= 最佳) continue;
				最佳 = 分;
				安排[r] = i;
			}
			if (安排[r] === undefined) return;
			键[r] = 取根键(根, 安排[r], 键) ?? 0;
		}
		const 选根 = 数据.候选.map(
			(根表) => 根表.find((r) => 是小集合(键[r])) ?? 无根,
		);
		const 菜单 = 数据.部件.map((_, 件) => {
			const 选项 = 最优拆分选项(数据.部件[件], 选根);
			随机.洗牌(选项);
			return { 件, 选项 };
		});
		const 选择 = 相容拆分(数据, 菜单, new BigUint64Array(数据.冲突.字数));
		if (!选择) return;
		const 拆分 = new Array<number>(菜单.length);
		for (const [件, 分] of 选择) 拆分[件] = 分;
		return { 安排, 选根, 拆分, 重复: 拆分.map(() => 1) };
	}

	冲突部件(编号: number, 已选: BigUint64Array) {
		const 结果 = new Set<number>();
		for (const [块, 掩码] of this.数据.冲突.掩码[编号]) {
			let 交集 = 已选[块] & 掩码;
			while (交集 !== 0n) {
				const 位 = (交集 & -交集).toString(2).length - 1;
				结果.add(this.拆分部件[64 * 块 + 位]);
				交集 &= 交集 - 1n;
			}
		}
		return 结果;
	}
}

class 搜索状态 {
	readonly 键: Uint8Array;
	readonly 部件码: Uint16Array;
	readonly 字码: Uint32Array;
	readonly 计数 = new Uint32Array(1 << 20);
	readonly 已选: BigUint64Array;
	readonly 声母组 = Array.from({ length: 31 }, () => new Set<number>());
	readonly 分组指标 = this.声母组.map(空编码指标);
	private readonly 首选 = new Uint32Array(1 << 20);
	private readonly 简码候选 = new Uint32Array(1 << 15);
	private readonly 简码收益 = new Float64Array(1 << 15);
	private readonly 简码长度: Uint8Array;
	指标: 指标 = { ...空编码指标(), 分数: 0, 小组: 0, 小根: 0, 补组: 0 };

	constructor(
		readonly 模型: 模型,
		readonly 解: FeihuaDecision,
	) {
		const { 数据 } = 模型;
		this.键 = new Uint8Array(数据.根.length);
		this.部件码 = new Uint16Array(数据.部件.length);
		this.字码 = new Uint32Array(数据.字.length);
		this.简码长度 = new Uint8Array(数据.字.length);
		this.已选 = new BigUint64Array(数据.冲突.字数);
		for (const r of 数据.归并顺序) {
			const 项 = 数据.根[r].空间[解.安排[r]];
			this.键[r] = 取根键(数据.根[r], 解.安排[r], this.键) ?? 0;
			this.指标.小根 += Number(是小集合(this.键[r]));
			this.调整名额(this.指标, r, 项, 1);
		}
		for (const [件, 分] of 解.拆分.entries()) {
			切换拆分位(this.已选, 数据.冲突.起点[件] + 分);
			this.部件码[件] = this.取部件码(件);
		}
		for (let i = 0; i < this.字码.length; i++) {
			const 码 = this.取字码(i);
			this.字码[i] = 码;
			if (码) {
				this.计数[码]++;
				this.声母组[码 & 31].add(i);
			}
		}
		for (let 声 = 1; 声 < this.声母组.length; 声++) {
			const 分组 = this.选简码并评分(声);
			this.分组指标[声] = 分组;
			this.指标.重码 += 分组.重码;
			this.指标.频序选重率 += 分组.频序选重率;
			this.指标.平均码长 += 分组.平均码长;
		}
		this.指标.分数 = this.取分数(this.指标);
	}

	private 取分数(指标: 编码指标) {
		if (this.模型.不加权) return 指标.重码;
		return 指标.频序选重率 + this.模型.码长系数 * 指标.平均码长;
	}

	private 取权重() {
		const { 数据, 权重表 } = this.模型;
		const 声 = 数据.零声母 === null ? 0 : this.键[数据.零声母];
		let 权重 = 权重表.get(声);
		if (权重 === undefined) {
			权重 = 取条目权重(数据, 声);
			权重表.set(声, 权重);
		}
		return 权重;
	}

	private 选简码并评分(声: number, 输出?: number[]): 编码指标 {
		const 条目 = this.声母组[声];
		const 指标 = 空编码指标();
		if (!条目.size) return 指标;
		const { 字码, 首选, 简码候选, 简码收益, 简码长度, 计数 } = this;
		const { 字 } = this.模型.数据;
		const { 字频, 频序 } = this.取权重();
		for (const i of 条目) {
			const 码 = 字码[i];
			const 首 = 首选[码];
			if (首 === 0) 首选[码] = i + 1;
			else if (字[i].频序 < 字[首 - 1].频序) {
				指标.重码++;
				指标.频序选重率 += 频序[首 - 1];
				首选[码] = i + 1;
			} else {
				指标.重码++;
				指标.频序选重率 += 频序[i];
			}
		}
		// 短前缀先分配。同一长度内，各前缀互不争用条目。
		for (let 长 = 1; 长 <= 3; 长++) {
			const 掩码 = (1 << (5 * 长)) - 1;
			const 前缀表: number[] = [];
			for (const i of 条目) {
				const 码 = 字码[i];
				const 前缀 = 码 & 掩码;
				if (简码长度[i] || 计数[前缀]) continue;
				const 收益 = 字频[i] * (码长(码) - 长);
				const 候 = 简码候选[前缀];
				if (候 === 0) {
					if (收益 <= 0) continue;
					前缀表.push(前缀);
				} else if (
					收益 < 简码收益[前缀] ||
					(收益 === 简码收益[前缀] && i > 候 - 1)
				) {
					continue;
				}
				简码候选[前缀] = i + 1;
				简码收益[前缀] = 收益;
			}
			for (const 前缀 of 前缀表) {
				简码长度[简码候选[前缀] - 1] = 长;
				简码候选[前缀] = 0;
			}
		}
		for (const i of 条目) {
			const 码 = 字码[i];
			const 简长 = 简码长度[i];
			if (输出) 输出[i] = 简长;
			指标.平均码长 += 字频[i] * (简长 || 码长(码));
			简码长度[i] = 0;
			首选[码] = 0;
		}
		return 指标;
	}

	导出简码() {
		const 长度 = new Array<number>(this.字码.length).fill(0);
		for (let 声 = 1; 声 < this.声母组.length; 声++) this.选简码并评分(声, 长度);
		return 长度;
	}

	private 调整名额(指标: 指标, r: number, 项: 布局, 差: number) {
		if (r === this.模型.数据.零声母 || 项.类别 !== "键") return;
		if (是小集合(项.键)) 指标.小组 += 差;
		else 指标.补组 += 差;
	}

	private 取部件码(件: number) {
		const 分 = this.模型.数据.部件[件].拆分[this.解.拆分[件]];
		let 码 = 0;
		for (let i = 0; i < Math.min(3, 分.length); i++) {
			码 |= this.键[this.解.选根[分[i]]] << (5 * i);
		}
		return 码;
	}

	private 取来源键(源: 来源) {
		if (源.类别 === "空") return 0;
		if (源.类别 === "根") return this.键[源.根];
		return (this.部件码[源.部件] >>> (5 * 源.偏移)) & 31;
	}

	private 取字码(i: number) {
		const { 数据 } = this.模型;
		const 字 = 数据.字[i];
		let 声 = 字.声;
		if (声 === 0) {
			if (数据.零声母 === null) throw Error("缺少零声母决策");
			声 = this.键[数据.零声母];
			if ((字.同字声键 & (1 << 声)) !== 0) return 0;
		}
		let 形 = 0;
		if (字.整字 === null) {
			形 =
				this.取来源键(字.来源[0]) |
				(this.取来源键(字.来源[1]) << 5) |
				(this.取来源键(字.来源[2]) << 10);
		} else {
			形 = this.部件码[字.整字];
			if (形 <= 31) {
				const 次 = this.解.重复[字.整字];
				if (次 >= 3) 形 |= 形 << 10;
				if (次 >= 2) 形 |= (形 & 31) << 5;
			}
		}
		return 拼全码(声, 形);
	}

	记录(): 记录 {
		return { ...this.指标, 解: 复制决策(this.解) };
	}

	试算(
		动作: 动作,
		随机: 随机数,
		接受: (指标: 指标) => boolean,
	): 指标 | undefined {
		const 模型 = this.模型;
		const { 数据 } = 模型;
		const 解 = this.解;
		const 指标 = { ...this.指标 };
		const 数组改动: Array<[数组, number, number]> = [];
		const 翻转: number[] = [];
		const 受影响件 = new Set<number>();
		const 受影响字 = new Set<number>();
		const 需检查拆分 = new Set<number>();
		const 候选 = new Set<number>();
		const 声母改动: Array<[number, number, number]> = [];
		const 零声母 = 数据.零声母;
		const 旧零声键 = 零声母 === null ? 0 : this.键[零声母];

		const 写 = (数组: 数组, i: number, 新: number) => {
			if (数组[i] === 新) return;
			数组改动.push([数组, i, 数组[i]]);
			数组[i] = 新;
		};
		const 翻 = (编号: number) => {
			切换拆分位(this.已选, 编号);
			翻转.push(编号);
		};
		const 回退 = (): undefined => {
			for (let i = 数组改动.length - 1; i >= 0; i--) {
				const [数组, 位, 旧] = 数组改动[i];
				数组[位] = 旧;
			}
			for (const 编号 of 翻转) 切换拆分位(this.已选, 编号);
			for (const [字, 旧声, 新声] of 声母改动) {
				if (新声) this.声母组[新声].delete(字);
				if (旧声) this.声母组[旧声].add(字);
			}
			return undefined;
		};

		if (动作.安排?.length) {
			const 待更新 = new Set<number>();
			for (const [r, i] of 动作.安排) {
				if (解.安排[r] === i) continue;
				const 空间 = 数据.根[r].空间;
				this.调整名额(指标, r, 空间[解.安排[r]], -1);
				this.调整名额(指标, r, 空间[i], 1);
				写(解.安排, r, i);
				待更新.add(r);
			}
			for (const r of 待更新) {
				for (const p of 模型.下游[r]) {
					const 项 = 数据.根[p].空间[解.安排[p]];
					if (项.类别 === "归并" && 项.目标 === r) 待更新.add(p);
				}
			}
			for (const r of [...待更新].sort(
				(甲, 乙) => 模型.顺位[甲] - 模型.顺位[乙],
			)) {
				const 键 = 取根键(数据.根[r], 解.安排[r], this.键);
				if (键 === null) return 回退();
				const 旧 = this.键[r];
				if (键 === 旧) continue;
				写(this.键, r, 键);
				const 旧小 = 是小集合(旧);
				const 新小 = 是小集合(键);
				指标.小根 += Number(新小) - Number(旧小);
				if (旧小 || 新小) {
					for (const c of 模型.根候选[r]) {
						受影响件.add(模型.候选部件[c]);
						if (旧小 !== 新小) 候选.add(c);
					}
				}
				for (const 字 of 模型.根字[r]) 受影响字.add(字);
			}
			if (!同笔合法(数据, this.键)) return 回退();
			for (const c of 候选) {
				const 旧 = 解.选根[c];
				if (旧 !== 无根 && 是小集合(this.键[旧])) continue;
				const 新 = 数据.候选[c].find((r) => 是小集合(this.键[r])) ?? 无根;
				if (新 === 旧) continue;
				写(解.选根, c, 新);
				if (新 === 无根 || 旧 === 无根) 需检查拆分.add(模型.候选部件[c]);
			}
		}
		if (动作.选根) {
			const [c, r] = 动作.选根;
			写(解.选根, c, r);
			受影响件.add(模型.候选部件[c]);
		}
		if (动作.重复) {
			const [件, 次] = 动作.重复;
			写(解.重复, 件, 次);
			for (const 字 of 模型.整字[件]) 受影响字.add(字);
		}
		if (动作.拆分) {
			const [件, 分] = 动作.拆分;
			需检查拆分.add(件);
			const 编号 = 数据.冲突.起点[件] + 分;
			for (const 邻 of 模型.冲突部件(编号, this.已选)) 需检查拆分.add(邻);
		}
		if (需检查拆分.size) {
			const 菜单 = [];
			for (const 件 of 需检查拆分) {
				const 选项 = 最优拆分选项(数据.部件[件], 解.选根);
				if (!选项.length) return 回退();
				if (动作.拆分?.[0] === 件) {
					if (!选项.includes(动作.拆分[1])) return 回退();
					菜单.push({ 件, 选项: [动作.拆分[1]] });
				} else {
					const 旧位 = 选项.indexOf(解.拆分[件]);
					if (旧位 >= 0 && !动作.拆分) continue;
					随机.洗牌(选项);
					菜单.push({ 件, 选项 });
				}
				翻(数据.冲突.起点[件] + 解.拆分[件]);
			}
			const 选择 = 相容拆分(数据, 菜单, this.已选);
			if (!选择) return 回退();
			for (const [件, 分] of 选择) {
				写(解.拆分, 件, 分);
				翻(数据.冲突.起点[件] + 分);
				受影响件.add(件);
			}
		}

		for (const 件 of 受影响件) {
			const 新 = this.取部件码(件);
			if (新 === this.部件码[件]) continue;
			写(this.部件码, 件, 新);
			for (const 字 of 模型.部件字[件]) 受影响字.add(字);
		}
		const 受影响声 = new Set<number>();
		for (const 字 of 受影响字) {
			const 新 = this.取字码(字);
			const 旧 = this.字码[字];
			if (新 === 旧) continue;
			写(this.字码, 字, 新);
			if (旧) {
				受影响声.add(旧 & 31);
				写(this.计数, 旧, this.计数[旧] - 1);
			}
			if (新) {
				受影响声.add(新 & 31);
				写(this.计数, 新, this.计数[新] + 1);
			}
			const 旧声 = 旧 & 31;
			const 新声 = 新 & 31;
			if (旧声 !== 新声) {
				if (旧声) this.声母组[旧声].delete(字);
				if (新声) this.声母组[新声].add(字);
				声母改动.push([字, 旧声, 新声]);
			}
		}
		// 零声母换键可能改变同字其他声母分摊的权重。
		if (零声母 !== null && this.键[零声母] !== 旧零声键) {
			for (let 声 = 1; 声 < this.声母组.length; 声++) 受影响声.add(声);
		}
		const 新指标: Array<[number, 编码指标]> = [];
		for (const 声 of 受影响声) {
			const 旧 = this.分组指标[声];
			const 新 = this.选简码并评分(声);
			指标.重码 += 新.重码 - 旧.重码;
			指标.频序选重率 += 新.频序选重率 - 旧.频序选重率;
			指标.平均码长 += 新.平均码长 - 旧.平均码长;
			新指标.push([声, 新]);
		}
		指标.分数 = this.取分数(指标);
		if (接受(指标)) {
			this.指标 = 指标;
			for (const [声, 分组] of 新指标) this.分组指标[声] = 分组;
		} else 回退();
		return 指标;
	}
}

function 碰撞根(状态: 搜索状态, 随机: 随机数) {
	const { 模型, 字码, 计数, 解 } = 状态;
	for (let 次 = 0; 次 < 32; 次++) {
		const i = 随机.范围(字码.length);
		if (计数[字码[i]] < 2) continue;
		const 字 = 模型.数据.字[i];
		let 位 = 随机.范围(3);
		let 件 = 字.整字;
		if (件 === null) {
			const 源 = 字.来源[位];
			if (源.类别 === "根") return 源.根;
			if (源.类别 === "空") continue;
			件 = 源.部件;
			位 = 源.偏移;
		}
		if (随机.范围(3) === 0 && 模型.部件可变根[件].length) {
			return 随机.抽样(模型.部件可变根[件]);
		}
		const 候 = 模型.数据.部件[件].拆分[解.拆分[件]][位];
		if (候 !== undefined) return 解.选根[候];
	}
}

function 交换键位(状态: 搜索状态, 随机: 随机数): 动作 | undefined {
	const { 模型, 解 } = 状态;
	const 同笔 = 模型.数据.同笔主根;
	const 集合 = 同笔 && 随机.范围(4) === 0 ? 同笔 : 模型.可变根;
	const 甲 = 随机.抽样(集合);
	const 乙 = 随机.抽样(集合);
	if (甲 === undefined || 乙 === undefined || 甲 === 乙) return;
	const 空间甲 = 模型.数据.根[甲].空间;
	const 空间乙 = 模型.数据.根[乙].空间;
	const 项甲 = 空间甲[解.安排[甲]];
	const 项乙 = 空间乙[解.安排[乙]];
	if (项甲.类别 !== "键" || 项乙.类别 !== "键" || 项甲.键 === 项乙.键) return;
	const 新甲 = 空间甲.findIndex((项) => 项.类别 === "键" && 项.键 === 项乙.键);
	const 新乙 = 空间乙.findIndex((项) => 项.类别 === "键" && 项.键 === 项甲.键);
	if (新甲 >= 0 && 新乙 >= 0)
		return {
			安排: [
				[甲, 新甲],
				[乙, 新乙],
			],
		};
}

interface 报价 {
	付费: number[];
	小集合: Array<{ 根: number; 安排: number; 分差: number }>;
	补集合: Array<{ 根: number; 安排: number; 分差: number }>;
}

function 计算报价(状态: 搜索状态, 随机: 随机数, 截止: number): 报价 {
	const { 模型, 解 } = 状态;
	const 报价: 报价 = { 付费: [], 小集合: [], 补集合: [] };
	for (const r of 模型.可变根) {
		if (Date.now() >= 截止) break;
		const 项 = 模型.数据.根[r].空间[解.安排[r]];
		if (r === 模型.数据.零声母 || 项.类别 !== "键" || !模型.免费安排[r].length)
			continue;
		报价.付费.push(r);
		const 当前组 = 是小集合(项.键) ? "小组" : "补组";
		const 列表 = 是小集合(项.键) ? 报价.小集合 : 报价.补集合;
		let 最小差 = Infinity;
		let 回收安排 = -1;
		for (const i of 模型.免费安排[r]) {
			const 试算 = 状态.试算({ 安排: [[r, i]] }, 随机, () => false);
			if (试算 && 试算[当前组] < 状态.指标[当前组]) {
				const 差 = 试算.分数 - 状态.指标.分数;
				if (差 < 最小差) {
					最小差 = 差;
					回收安排 = i;
				}
			}
		}
		if (回收安排 >= 0) 列表.push({ 根: r, 安排: 回收安排, 分差: 最小差 });
	}
	报价.小集合.sort((甲, 乙) => 甲.分差 - 乙.分差);
	报价.补集合.sort((甲, 乙) => 甲.分差 - 乙.分差);
	return 报价;
}

function 提议(
	状态: 搜索状态,
	预算: 预算,
	报价: 报价,
	随机: 随机数,
): 动作 | undefined {
	const { 模型, 解, 键 } = 状态;
	const { 数据 } = 模型;
	const 操作 = 随机.范围(100);
	if (操作 < 8) {
		const 件 = 随机.抽样(模型.可重复);
		if (件 !== undefined && 状态.部件码[件] <= 31) {
			const 次 = 1 + 随机.范围(3);
			if (次 !== 解.重复[件]) return { 重复: [件, 次] };
		}
		return;
	}
	if (操作 < 15) {
		const 件 = 随机.抽样(模型.可换拆分);
		if (件 !== undefined) {
			const 分 = 随机.抽样(最优拆分选项(数据.部件[件], 解.选根));
			if (分 !== undefined && 分 !== 解.拆分[件]) return { 拆分: [件, 分] };
		}
		return;
	}
	if (操作 < 20) {
		const c = 随机.抽样(模型.可换候选);
		if (c !== undefined) {
			const r = 随机.抽样(数据.候选[c]);
			if (r !== undefined && 是小集合(键[r]) && r !== 解.选根[c])
				return { 选根: [c, r] };
		}
		return;
	}
	if (操作 < 27) return 交换键位(状态, 随机);

	if (操作 >= 98) {
		const 组 = 随机.抽样(模型.联动根);
		if (组)
			return {
				安排: 组
					.filter(() => 随机.范围(2) === 0)
					.map((r) => [r, 随机.范围(数据.根[r].空间.length)]),
			};
	}
	const 根池 = 操作 >= 92 ? 模型.备选根 : 操作 >= 81 ? 报价.付费 : 模型.必要根;
	let r =
		(操作 < 58 ? 碰撞根(状态, 随机) : undefined) ??
		随机.抽样(根池) ??
		随机.抽样(模型.可变根);
	if (r === undefined) return;
	let 空间 = 数据.根[r].空间;
	let 旧 = 空间[解.安排[r]];
	while (旧.类别 === "归并" && (空间.length === 1 || 随机.范围(2) === 0)) {
		r = 旧.目标;
		空间 = 数据.根[r].空间;
		旧 = 空间[解.安排[r]];
	}
	if (空间.length < 2) return;
	const 免费 =
		操作 >= 81 && 操作 < 92 ? 随机.抽样(模型.免费安排[r]) : undefined;
	const 新安排 = 免费 ?? 随机.范围(空间.length);
	if (新安排 === 解.安排[r]) return;
	const 安排: 修改[] = [[r, 新安排]];
	const 新 = 空间[新安排];
	if (新.类别 === "键" && r !== 数据.零声母) {
		const 小 = 是小集合(新.键);
		const 名额 = 小 ? "小组" : "补组";
		const 需要新名额 = 旧.类别 !== "键" || 是小集合(旧.键) !== 小;
		if (需要新名额 && 状态.指标[名额] >= 预算[名额] && 随机.范围(5) !== 0) {
			const 列表 = 小 ? 报价.小集合 : 报价.补集合;
			for (let 次 = 0; 次 < 5 && 列表.length; 次++) {
				const i = Math.min(
					随机.范围(列表.length),
					随机.范围(列表.length),
					随机.范围(列表.length),
				);
				const 回收 = 列表[i];
				const 回收项 = 数据.根[回收.根].空间[解.安排[回收.根]];
				if (回收.根 === r || 回收项.类别 !== "键" || 是小集合(回收项.键) !== 小)
					continue;
				安排.push([回收.根, 回收.安排]);
				break;
			}
		}
	}
	return { 安排 };
}

interface 搜索参数 {
	数据: FeihuaData;
	码长系数: number;
	不加权: boolean;
	种子: bigint;
	预算: 预算;
	开始: number;
	截止: number;
}

async function 搜索(
	参数: 搜索参数,
	广播: (记录: 记录) => void,
	读榜: () => 记录 | undefined,
): Promise<记录 | undefined> {
	const { 数据, 码长系数, 不加权, 种子, 预算, 开始, 截止 } = 参数;
	const 模型数据 = new 模型(数据, 码长系数, 不加权);
	const 评分倍率 = 不加权 ? 退火评分倍率 / 数据.字.length : 退火评分倍率;
	const 随机 = new 随机数(种子);
	let 解: FeihuaDecision | undefined;
	for (let 尝试 = 0; !解 && Date.now() < 截止; 尝试++)
		解 = 模型数据.冷启动(随机, 尝试);
	if (!解) return;

	let 状态 = new 搜索状态(模型数据, 解);
	let 最好: 记录 | undefined;
	let 阶段 = -1;
	let 报价: 报价 = { 付费: [], 小集合: [], 补集合: [] };
	let 下次报价 = 0;
	let 上次让出 = Date.now();

	const 更新纪录 = () => {
		const 指标 = 状态.指标;
		if (
			超额(指标, 预算) === 0 &&
			(最好 === undefined || 指标.分数 < 最好.分数 - 1e-12)
		) {
			最好 = 状态.记录();
		}
	};

	更新纪录();
	while (Date.now() < 截止) {
		const 当前 = Date.now();
		const 进度 = Math.max(0, (当前 - 开始) / (截止 - 开始)) * 进度段数;
		const 新阶段 = Math.floor(进度);
		if (新阶段 !== 阶段) {
			if (最好) 广播(最好);
			const 公布 = 读榜();
			if (
				阶段 >= 0 &&
				公布 &&
				公布.分数 < (最好?.分数 ?? Infinity) - 1e-12 &&
				随机.范围(4) !== 0
			) {
				状态 = new 搜索状态(模型数据, 复制决策(公布.解));
				更新纪录();
			}
			阶段 = 新阶段;
			下次报价 = 0;
		}
		const 段内 = 进度 - 新阶段;
		const 温度 = (阶段 === 0 ? 2.6 : 1.15) * (1 - 段内) ** 2 + 0.08;
		const 惩罚 = 5 + 12 * 段内;
		if (当前 >= 下次报价) {
			报价 = 计算报价(状态, 随机, Math.min(截止, 当前 + 15));
			下次报价 = Date.now() + 90;
		}
		for (let i = 0; i < 256 && Date.now() < 截止; i++) {
			const 动作 = 提议(状态, 预算, 报价, 随机);
			if (!动作) continue;
			状态.试算(动作, 随机, (指标) => {
				const 差 =
					评分倍率 * (指标.分数 - 状态.指标.分数) +
					惩罚 * (超额(指标, 预算) - 超额(状态.指标, 预算));
				return 差 <= 0 || Math.log(随机.小数()) < -差 / 温度;
			});
			更新纪录();
		}
		if (Date.now() - 上次让出 >= 16) {
			await new Promise<void>((继续) => setImmediate(继续));
			上次让出 = Date.now();
		}
	}
	if (最好) 广播(最好);
	return 最好;
}

type 消息 = { 类型: "榜单" | "完成"; 记录?: 记录 };

async function 工作线程(参数: 搜索参数) {
	const 端口 = parentPort;
	if (!端口) throw Error("搜索线程缺少通信端口");
	let 榜单: 记录 | undefined;
	端口.on("message", (收到: 记录) => {
		榜单 = 收到;
	});
	const 记录 = await 搜索(
		参数,
		(记录) => 端口.postMessage({ 类型: "榜单", 记录 }),
		() => 榜单,
	);
	端口.postMessage({ 类型: "完成", 记录 });
	端口.close();
}

async function 并行搜索(参数: 搜索参数, 线程数: number) {
	if (线程数 === 1)
		return 搜索(
			参数,
			() => {},
			() => undefined,
		);
	const 线程组 = new Set<Worker>();
	let 最好: 记录 | undefined;
	try {
		await Promise.all(
			Array.from(
				{ length: 线程数 },
				(_, i) =>
					new Promise<void>((完成, 失败) => {
						const 线程 = new Worker(fileURLToPath(import.meta.url), {
							workerData: {
								...参数,
								种子: BigInt.asUintN(64, 参数.种子 + BigInt(i) * 种子步长),
							},
						});
						线程组.add(线程);
						线程.on("message", ({ 类型, 记录 }: 消息) => {
							if (
								记录 &&
								(最好 === undefined || 记录.分数 < 最好.分数 - 1e-12)
							) {
								最好 = 记录;
								for (const 邻 of 线程组) if (邻 !== 线程) 邻.postMessage(记录);
							}
							if (类型 === "完成") 完成();
						});
						线程.once("error", 失败);
						线程.once("exit", (状态) => {
							线程组.delete(线程);
							if (状态 !== 0) 失败(Error(`搜索线程异常退出（${状态}）`));
							else 完成();
						});
					}),
			),
		);
		return 最好;
	} finally {
		await Promise.all([...线程组].map((线程) => 线程.terminate()));
	}
}

const 用法 = `用法：bun feihua/solver.ts [选项]
  --input <file>             输入（默认 output/feihua/input.json，别名 --tree-data）
  --data-dir <dir>           从指定目录读取 input.json
  -o, --output <file>        输出（默认 output/feihua-optimization/solution.json，别名 --out）
  --seconds <sec>            搜索时限（默认 60 秒，别名 --time-budget）
  -t, --threads <N>          搜索线程数（默认可用并行度）
  --seed <uint64>            随机种子（默认 42）
  --unweighted               仅优化不加权全码选重数
  --length-weight <n>        探索用码长系数（默认 ${默认码长系数}）
  --b-budget <N>             B 区组数上限（默认 50）
  --b-root-budget <N>        B 区根数上限（默认 150）
  --complement-budget <N>    补集合例外组数上限（默认 30）`;

function 读取整数(
	名称: string,
	值: string | undefined,
	缺省: number,
	下限: number,
	上限 = Number.MAX_SAFE_INTEGER,
) {
	if (值 === undefined) return 缺省;
	const 数 = Number(值);
	if (
		!/^\d+$/.test(值) ||
		!Number.isSafeInteger(数) ||
		数 < 下限 ||
		数 > 上限
	) {
		throw Error(`--${名称} 需要 ${下限} 到 ${上限} 的整数`);
	}
	return 数;
}

async function 主程序() {
	const { values } = parseArgs({
		options: {
			help: { type: "boolean", short: "h" },
			input: { type: "string" },
			"tree-data": { type: "string" },
			"data-dir": { type: "string" },
			output: { type: "string", short: "o" },
			out: { type: "string" },
			seconds: { type: "string" },
			"time-budget": { type: "string" },
			threads: { type: "string", short: "t" },
			seed: { type: "string" },
			unweighted: { type: "boolean" },
			"length-weight": { type: "string" },
			"b-budget": { type: "string" },
			"b-root-budget": { type: "string" },
			"complement-budget": { type: "string" },
		},
	});
	if (values.help) {
		console.log(用法);
		return;
	}
	const 输入参数 = values.input ?? values["tree-data"];
	if (输入参数 !== undefined && values["data-dir"] !== undefined) {
		throw Error("--input 与 --data-dir 只能指定一个");
	}
	const 输入 = resolve(
		输入参数 ?? join(values["data-dir"] ?? "output/feihua", "input.json"),
	);
	const 输出 = resolve(
		values.output ?? values.out ?? "output/feihua-optimization/solution.json",
	);
	if (输入 === 输出) throw Error("解文件不能覆盖问题输入");
	const 秒 = Number(values.seconds ?? values["time-budget"] ?? 60);
	if (
		!Number.isFinite(秒) ||
		秒 <= 0 ||
		秒 * 1000 > Number.MAX_SAFE_INTEGER - Date.now()
	)
		throw Error("搜索时限必须是有效的正数");
	const 线程数 = 读取整数(
		"threads",
		values.threads,
		availableParallelism(),
		1,
		Number.MAX_SAFE_INTEGER,
	);
	const 种子文本 = values.seed ?? "42";
	if (!/^\d+$/.test(种子文本) || BigInt(种子文本) >= 1n << 64n)
		throw Error("种子必须是无符号 64 位整数");
	const 种子 = BigInt(种子文本);
	const 预算: 预算 = {
		小组: 读取整数("b-budget", values["b-budget"], 默认预算.小组, 0),
		小根: 读取整数("b-root-budget", values["b-root-budget"], 默认预算.小根, 0),
		补组: 读取整数(
			"complement-budget",
			values["complement-budget"],
			默认预算.补组,
			0,
		),
	};
	const 载入开始 = Date.now();
	const 不加权 = values.unweighted ?? false;
	const 码长系数 = Number(values["length-weight"] ?? 默认码长系数);
	if (
		!Number.isFinite(码长系数) ||
		码长系数 < 0 ||
		码长系数 > Number.MAX_SAFE_INTEGER
	)
		throw Error("码长系数必须是有效的非负数");
	const 数据 = loadData(输入);
	console.log(`载入输入：${((Date.now() - 载入开始) / 1000).toFixed(3)} 秒`);
	const 开始 = Date.now();
	const 最好 = await 并行搜索(
		{ 数据, 码长系数, 不加权, 种子, 预算, 开始, 截止: 开始 + 秒 * 1000 },
		线程数,
	);
	if (!最好)
		throw Error("限时内未找到满足 B 组数、B 根数和补集合例外组数上限的解");
	const { 安排, 拆分, 选根, 重复 } = 最好.解;
	const 简长 = new 搜索状态(
		new 模型(数据, 码长系数, 不加权),
		最好.解,
	).导出简码();
	mkdirSync(dirname(输出), { recursive: true });
	const 临时 = `${输出}.${process.pid}.tmp`;
	try {
		writeFileSync(
			临时,
			JSON.stringify({
				assignments: 安排,
				splits: 拆分,
				selected_roots: 选根,
				repeats: 重复,
				short_lengths: 简长,
			}),
		);
		const 结果 = analyzeSolution(临时, 数据);
		if (!结果.ok) throw Error(`求解结果核验失败：${结果.error}`);
		const { analysis } = 结果;
		if (
			analysis.重码 !== 最好.重码 ||
			Math.abs(analysis.字频序加权选重率 - 最好.频序选重率) > 1e-9 ||
			Math.abs(analysis.平均码长 - 最好.平均码长) > 1e-9 ||
			analysis.小集合组数 !== 最好.小组 ||
			analysis.小集合根数 !== 最好.小根 ||
			analysis.补集合例外组数 !== 最好.补组
		) {
			throw Error("求解结果的增量统计与独立评分不一致");
		}
		renameSync(临时, 输出);
	} finally {
		rmSync(临时, { force: true });
	}
	console.log(
		`分数 ${最好.分数.toFixed(6)}，频序加权选重率 ${(100 * 最好.频序选重率).toFixed(4)}%，选重数 ${最好.重码}，平均码长 ${最好.平均码长.toFixed(4)}，B ${最好.小组} 组 ${最好.小根} 根，补例外 ${最好.补组}，${线程数} 线程，总耗时 ${((Date.now() - 载入开始) / 1000).toFixed(3)} 秒，解文件 ${输出}`,
	);
}

try {
	if (!isMainThread) await 工作线程(workerData as 搜索参数);
	else if (
		process.argv[1] &&
		pathToFileURL(resolve(process.argv[1])).href === import.meta.url
	)
		await 主程序();
} catch (错误) {
	if (!isMainThread) throw 错误;
	console.error(错误 instanceof Error ? 错误.message : 错误);
	process.exitCode = 1;
}
