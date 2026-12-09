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
	A区键码,
	analyzeSolution,
	B_GROUP_LIMIT,
	B_ROOT_LIMIT,
	COMPLEMENT_GROUP_LIMIT,
	type FeihuaData,
	type FeihuaDecision,
	loadData,
	一级简码均衡码长,
	一级简码码长,
	代表有效,
	冲突相容,
	分组顺位,
	取A区声母归并键,
	取条目权重,
	取根键,
	导出解,
	拼全码,
	无根,
	是优先条目,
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
	均衡码长: number;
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
const 空编码指标 = (): 编码指标 => ({
	重码: 0,
	频序选重率: 0,
	平均码长: 0,
	均衡码长: 0,
});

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
	readonly 根候选: number[][];
	readonly 根字: number[][];
	readonly 部件字: number[][];
	readonly 整字: number[][];
	readonly 整件根部件: number[][];
	readonly 候选部件: Uint32Array;
	readonly 可变根: number[] = [];
	readonly 可重复: number[] = [];
	readonly 可取整件根: number[] = [];
	readonly 可换候选: number[] = [];
	readonly 允许键: number[];
	readonly 拆分部件: Uint32Array;

	constructor(
		readonly 数据: FeihuaData,
		readonly 码长系数: number,
		readonly 不加权: boolean,
	) {
		const { 根, 候选, 部件, 字, 零声母, 归并顺序, 冲突 } = 数据;
		this.下游 = 根.map(() => []);
		this.根候选 = 根.map(() => []);
		this.根字 = 根.map(() => []);
		this.部件字 = 部件.map(() => []);
		this.整字 = 部件.map(() => []);
		this.整件根部件 = 根.map(() => []);
		this.候选部件 = new Uint32Array(候选.length);
		this.拆分部件 = new Uint32Array(冲突.掩码.length);
		this.允许键 = 根.map(({ 落键, 空间 }) => {
			let 掩码 = 空间[0]?.类别 === "关闭" ? 1 : 0;
			for (let 键 = 1; 键 <= 30; 键++) {
				if (键域包含(落键, 键)) 掩码 |= 1 << 键;
			}
			return 掩码;
		});
		for (const [r, { 空间 }] of 根.entries()) {
			if (空间.length > 1) this.可变根.push(r);
			for (const 项 of 空间) if (项.类别 === "归并") this.下游[项.目标].push(r);
		}
		for (let i = 归并顺序.length - 1; i >= 0; i--) {
			const r = 归并顺序[i];
			const [项] = 根[r].空间;
			if (根[r].空间.length === 1 && 项.类别 === "归并") {
				this.允许键[项.目标] &= this.允许键[r];
			}
		}
		部件.forEach(({ 候选起点, 拆分 }, 件) => {
			const 终点 = 部件[件 + 1]?.候选起点 ?? 候选.length;
			this.拆分部件.fill(件, 冲突.起点[件], 冲突.起点[件] + 拆分.length);
			for (let 候 = 候选起点; 候 < 终点; 候++) {
				this.候选部件[候] = 件;
				if (候选[候].length > 1) this.可换候选.push(候);
				for (const r of 候选[候]) {
					this.根候选[r].push(候);
				}
			}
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
			const 整件根 = 部件[件].整件根;
			if (整件根 !== null) {
				this.整件根部件[整件根].push(件);
				this.可取整件根.push(件);
			}
		}
	}

	冷启动(随机: 随机数, 尝试: number): FeihuaDecision | undefined {
		const { 数据 } = this;
		const 安排 = new Array<number>(数据.根.length);
		const 分组 = new Map<number, number>();
		const 键 = new Uint8Array(数据.根.length);
		const 零声母 = 数据.零声母;
		if (零声母 !== null) {
			const 根 = 数据.根[零声母];
			const 选项 = 根.空间.flatMap((_, i) => {
				const 位 = 取根键(根, i, 键);
				return 位 !== null && this.允许键[零声母] & (1 << 位) ? [i] : [];
			});
			const 选 = 随机.抽样(选项);
			if (选 === undefined) return;
			安排[零声母] = 选;
			键[零声母] = 取根键(根, 选, 键) ?? 0;
		}
		if (!this.匹配声母归并(安排, 键, 随机)) return;
		for (const r of 数据.归并顺序) {
			const 根 = 数据.根[r];
			const 保留 = 安排[r];
			const 小区优先 = 尝试 % 4 !== 0 && 随机.范围(10) === 0;
			const 启用 = 尝试 % 4 !== 0 && 随机.范围(140) === 0;
			const 备选 = 根.空间[0].类别 === "关闭";
			let 最佳 = Infinity;
			for (const [i, 项] of 根.空间.entries()) {
				if (保留 !== undefined && i !== 保留) continue;
				if (
					项.类别 === "归并" &&
					项.同组 !== undefined &&
					(分组顺位(数据, 安排, 项.目标) !== 1 ||
						(分组.has(项.目标) && 分组.get(项.目标) !== 项.同组))
				)
					continue;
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
			if (最佳 === Infinity) return;
			const 选 = 根.空间[安排[r]];
			if (选.类别 === "归并" && 选.同组 !== undefined)
				分组.set(选.目标, 选.同组);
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

	private 匹配声母归并(安排: number[], 键: Uint8Array, 随机: 随机数) {
		const { 根, 零声母, 同笔主根 } = this.数据;
		const 候选 = Array.from({ length: 31 }, () => [] as 修改[]);
		const 根顺序 = 根.map((_, r) => r);
		随机.洗牌(根顺序);
		for (const r of 根顺序) {
			if (r === 零声母 || 同笔主根?.includes(r)) continue;
			for (const [i, 项] of 根[r].空间.entries()) {
				if (项.类别 !== "声" && !(项.类别 === "归并" && 项.目标 === 零声母))
					continue;
				const 位 = 取根键(根[r], i, 键);
				if (位 === null || !(this.允许键[r] & (1 << 位))) continue;
				const 声键 = 取A区声母归并键(项, 零声母, 位);
				if (声键) 候选[声键].push([r, i]);
			}
		}
		// 每个字根只能为一个键提供覆盖，必要时沿增广路改配。
		const 已匹配 = new Map<number, { 位: number; 选: number }>();
		const 匹配 = (位: number, 已访问: Set<number>): boolean => {
			for (const [r, 选] of 候选[位]) {
				if (已访问.has(r)) continue;
				已访问.add(r);
				const 旧 = 已匹配.get(r);
				if (旧 && !匹配(旧.位, 已访问)) continue;
				已匹配.set(r, { 位, 选 });
				return true;
			}
			return false;
		};
		if (!A区键码.every((位) => 匹配(位, new Set()))) return false;
		for (const [r, { 选 }] of 已匹配) 安排[r] = 选;
		return true;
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
	private readonly 声母归并数 = new Uint32Array(31);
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
		for (const r of [...数据.归并顺序].sort(
			(a, b) => 分组顺位(数据, 解.安排, a) - 分组顺位(数据, 解.安排, b),
		)) {
			const 项 = 数据.根[r].空间[解.安排[r]];
			this.键[r] = 取根键(数据.根[r], 解.安排[r], this.键) ?? 0;
			if (r !== 数据.零声母) {
				const 声键 = 取A区声母归并键(项, 数据.零声母, this.键[r]);
				if (声键) this.声母归并数[声键]++;
			}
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
			this.指标.均衡码长 += 分组.均衡码长;
		}
		this.指标.分数 = this.取分数(this.指标);
	}

	private 取分数(指标: 编码指标) {
		if (this.模型.不加权) return 指标.重码;
		return 指标.频序选重率 + this.模型.码长系数 * 指标.均衡码长;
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
		const { 字频, 频序, 首选字频 } = this.取权重();
		for (const i of 条目) {
			const 码 = 字码[i];
			const 首 = 首选[码];
			if (首 === 0) 首选[码] = i + 1;
			else if (是优先条目(首选字频, i, 首 - 1)) {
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
			const 计分长 = 长 === 1 ? 一级简码码长 : 长;
			const 前缀表: number[] = [];
			for (const i of 条目) {
				const 码 = 字码[i];
				const 前缀 = 码 & 掩码;
				if (简码长度[i] || 计数[前缀]) continue;
				const 收益 = 字频[i] * (码长(码) - 计分长);
				const 候 = 简码候选[前缀];
				if (候 === 0) {
					if (收益 <= 0 && (长 !== 1 || 字频[i] === 0)) continue;
					前缀表.push(前缀);
				} else {
					// 一级简码的平均码长收益相同时，再比较均衡码长收益。
					const 频差 = 长 === 1 ? 字频[i] - 字频[候 - 1] : 0;
					if (
						收益 < 简码收益[前缀] ||
						(收益 === 简码收益[前缀] &&
							(频差 < 0 || (频差 === 0 && i > 候 - 1)))
					)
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
			const 实长 = 简长 || 码长(码);
			指标.平均码长 += 字频[i] * (简长 === 1 ? 一级简码码长 : 实长);
			指标.均衡码长 += 字频[i] * (简长 === 1 ? 一级简码均衡码长 : 实长);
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
			const 次 = this.解.重复[字.整字];
			const 整件根 = 数据.部件[字.整字].整件根;
			if (次 === 0 && 整件根 !== null) 形 = this.键[整件根];
			else {
				形 = this.部件码[字.整字];
				if (形 <= 31) {
					if (次 >= 3) 形 |= 形 << 10;
					if (次 >= 2) 形 |= (形 & 31) << 5;
				}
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
			const 旧安排 = new Map<number, number>();
			for (const [r, i] of 动作.安排) {
				if (解.安排[r] === i) continue;
				const 空间 = 数据.根[r].空间;
				this.调整名额(指标, r, 空间[解.安排[r]], -1);
				this.调整名额(指标, r, 空间[i], 1);
				if (!旧安排.has(r)) 旧安排.set(r, 解.安排[r]);
				写(解.安排, r, i);
				待更新.add(r);
			}
			const 代表集 = new Set<number>();
			for (const r of 待更新) {
				const 项 = 数据.根[r].空间[解.安排[r]];
				if (项.类别 === "归并" && 项.同组 !== undefined) 代表集.add(项.目标);
			}
			for (const 主 of 代表集) {
				let 类号: number | undefined;
				for (const r of 模型.下游[主]) {
					const 项 = 数据.根[r].空间[解.安排[r]];
					if (项.类别 !== "归并" || 项.目标 !== 主 || 项.同组 === undefined)
						continue;
					if (类号 !== undefined && 类号 !== 项.同组) return 回退();
					类号 = 项.同组;
				}
			}
			for (const r of 待更新) {
				for (const p of 模型.下游[r]) {
					const 项 = 数据.根[p].空间[解.安排[p]];
					if (项.类别 === "归并" && 项.目标 === r) 待更新.add(p);
				}
			}
			for (const r of [...待更新].sort(
				(a, b) => 分组顺位(数据, 解.安排, a) - 分组顺位(数据, 解.安排, b),
			)) {
				if (!代表有效(数据, 解.安排, r)) return 回退();
				const 键 = 取根键(数据.根[r], 解.安排[r], this.键);
				if (键 === null) return 回退();
				const 旧 = this.键[r];
				if (r !== 零声母) {
					const 空间 = 数据.根[r].空间;
					const 旧声键 = 取A区声母归并键(
						空间[旧安排.get(r) ?? 解.安排[r]],
						零声母,
						旧,
					);
					const 新声键 = 取A区声母归并键(空间[解.安排[r]], 零声母, 键);
					if (旧声键 !== 新声键) {
						if (旧声键)
							写(this.声母归并数, 旧声键, this.声母归并数[旧声键] - 1);
						if (新声键)
							写(this.声母归并数, 新声键, this.声母归并数[新声键] + 1);
					}
				}
				if (键 === 旧) continue;
				写(this.键, r, 键);
				for (const 件 of 模型.整件根部件[r]) {
					if (解.重复[件] !== 0) continue;
					if (!键域包含("complement", 键)) 写(解.重复, 件, 1);
					for (const 字 of 模型.整字[件]) 受影响字.add(字);
				}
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
			if (A区键码.some((位) => !this.声母归并数[位])) return 回退();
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
			const 整件根 = 数据.部件[件].整件根;
			if (
				次 === 0 &&
				(整件根 === null || !键域包含("complement", this.键[整件根]))
			)
				return 回退();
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
				if (模型.不加权) 指标.重码 -= Number(this.计数[旧] > 1);
				else 受影响声.add(旧 & 31);
				写(this.计数, 旧, this.计数[旧] - 1);
			}
			if (新) {
				if (模型.不加权) 指标.重码 += Number(this.计数[新] > 0);
				else 受影响声.add(新 & 31);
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
		if (!模型.不加权 && 零声母 !== null && this.键[零声母] !== 旧零声键) {
			for (let 声 = 1; 声 < this.声母组.length; 声++) 受影响声.add(声);
		}
		const 新指标: Array<[number, 编码指标]> = [];
		for (const 声 of 受影响声) {
			const 旧 = this.分组指标[声];
			const 新 = this.选简码并评分(声);
			指标.重码 += 新.重码 - 旧.重码;
			指标.频序选重率 += 新.频序选重率 - 旧.频序选重率;
			指标.平均码长 += 新.平均码长 - 旧.平均码长;
			指标.均衡码长 += 新.均衡码长 - 旧.均衡码长;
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

function 搜索邻域(状态: 搜索状态) {
	const 前字 = new Map<number, number>();
	const 字对: 修改[] = [];
	for (const [i, 码] of 状态.字码.entries()) {
		if (!码 || 状态.计数[码] < 2) continue;
		const 前 = 前字.get(码);
		if (前 !== undefined) 字对.push([前, i]);
		前字.set(码, i);
	}
	const 启用根 = 状态.模型.可变根.filter((r) => 状态.键[r] !== 0);
	return { 字对, 启用根 };
}

function 取码位置(状态: 搜索状态, i: number, 位: number) {
	const {
		模型: { 数据 },
		解,
	} = 状态;
	const 字 = 数据.字[i];
	let 件 = 字.整字;
	if (件 === null) {
		const 源 = 字.来源[位];
		if (源.类别 === "空") return;
		if (源.类别 === "根") return { 根: 源.根 };
		件 = 源.部件;
		位 = 源.偏移;
	} else {
		if (解.重复[件] === 0) {
			const 根 = 数据.部件[件].整件根;
			return 位 === 0 && 根 !== null ? { 根 } : undefined;
		}
		if (状态.部件码[件] <= 31 && 位 < 解.重复[件]) 位 = 0;
	}
	const 分 = 数据.部件[件].拆分[解.拆分[件]];
	const 候选 = 分[位];
	return { 件, 位, 根: 候选 === undefined ? undefined : 解.选根[候选] };
}

// 一次变更同一等价类内的代表及其全部普通成员。强归并随所属字根解析。
function 更换代表(
	状态: 搜索状态,
	成员: number,
	随机: 随机数,
): 动作 | undefined {
	const { 模型, 解 } = 状态;
	const { 根 } = 模型.数据;
	const 项 = 根[成员].空间[解.安排[成员]];
	if (项.类别 !== "归并" || 项.同组 === undefined) return;
	const 主 = 项.目标;
	const 接任 = 随机.范围(模型.数据.输入.roots[成员].space.length);
	if (
		分组顺位(模型.数据, 解.安排, 主) !== 1 ||
		!取根键(根[成员], 接任, 状态.键)
	)
		return;
	const 安排: 修改[] = [[成员, 接任]];
	const 其余 = new Set([主]);
	for (const r of 模型.下游[主]) {
		const 旧 = 根[r].空间[解.安排[r]];
		if (
			r !== 成员 &&
			旧.类别 === "归并" &&
			旧.同组 === 项.同组 &&
			旧.目标 === 主
		)
			其余.add(r);
	}
	for (const r of 其余) {
		const i = 根[r].空间.findIndex(
			(v) => v.类别 === "归并" && v.同组 === 项.同组 && v.目标 === 成员,
		);
		if (i < 0) return;
		安排.push([r, i]);
	}
	return { 安排 };
}

function 改根(
	状态: 搜索状态,
	根: number,
	新: number,
	启用根: number[],
	预算: 预算,
	随机: 随机数,
): 动作 | undefined {
	const {
		模型: { 数据 },
		解,
		指标,
		键,
	} = 状态;
	if (新 === 解.安排[根]) return;
	const 字根 = 数据.根[根];
	const 新键 = 取根键(字根, 新, 键);
	if (新键 === null) return;
	const 小 = 是小集合(新键);
	const 旧 = 字根.空间[解.安排[根]];
	const 区 = 小 ? "小组" : "补组";
	const 缺组 =
		根 !== 数据.零声母 &&
		字根.空间[新].类别 === "键" &&
		(旧.类别 !== "键" || 小 !== 是小集合(旧.键)) &&
		指标[区] >= 预算[区];
	const 缺根 = 小 && !是小集合(键[根]) && 指标.小根 >= 预算.小根;
	const 安排: 修改[] = [[根, 新]];
	if (!缺组 && !缺根) return { 安排 };
	for (let i = 0; i < 32; i++) {
		const r = 随机.抽样(启用根);
		if (r === undefined || r === 根 || r === 数据.零声母) continue;
		const 捐根 = 数据.根[r];
		if (
			!键[r] ||
			(缺根 && !是小集合(键[r])) ||
			(缺组 && (捐根.空间[解.安排[r]].类别 !== "键" || 是小集合(键[r]) !== 小))
		)
			continue;
		const 起 = 随机.范围(捐根.空间.length);
		let 备选 = -1;
		for (let j = 0; j < 捐根.空间.length; j++) {
			const k = (起 + j) % 捐根.空间.length;
			if (k === 解.安排[r] || (缺组 && 捐根.空间[k].类别 === "键")) continue;
			const 值 = 取根键(捐根, k, 键);
			if (值 === null || (缺根 && 是小集合(值))) continue;
			备选 = k;
			if (值 === 键[r] || 缺根) break;
		}
		if (备选 >= 0) return { 安排: [...安排, [r, 备选]] };
	}
}

function 拆分提议(
	状态: 搜索状态,
	件: number,
	位: number,
	邻域: ReturnType<typeof 搜索邻域>,
	预算: 预算,
	随机: 随机数,
): 动作 | undefined {
	const {
		模型: { 数据 },
		解,
	} = 状态;
	const { 拆分, 拆分优先级 } = 数据.部件[件];
	const 当前 = 解.拆分[件];
	const 上限 = 拆分优先级[当前];
	let 末 = 当前 + 1;
	while (拆分优先级[末] === 上限) 末++;
	const 起 = 随机.范围(末);
	for (let i = 0; i < Math.min(32, 末); i++) {
		const 目标 = (起 + i) % 末;
		const 分 = 拆分[目标];
		if (分[位] === 拆分[当前][位]) continue;
		const 缺失 = 分.filter((h) => 解.选根[h] === 无根);
		if (!缺失.length) return { 拆分: [件, 目标] };
		const r = 随机.抽样(数据.候选[缺失[0]]);
		if (r === undefined || !缺失.every((h) => 数据.候选[h].includes(r)))
			continue;
		const 根 = 数据.根[r];
		const 起键 = 随机.范围(根.空间.length);
		for (let j = 0; j < 根.空间.length; j++) {
			const k = (起键 + j) % 根.空间.length;
			if (!是小集合(取根键(根, k, 状态.键) ?? 0)) continue;
			const 动作 = 改根(状态, r, k, 邻域.启用根, 预算, 随机);
			if (动作) return { ...动作, 拆分: [件, 目标] };
		}
	}
}

function 提议(
	状态: 搜索状态,
	邻域: ReturnType<typeof 搜索邻域>,
	预算: 预算,
	随机: 随机数,
): 动作 | undefined {
	const { 模型, 解 } = 状态;
	const { 数据 } = 模型;
	const 模式 = 随机.范围(100);
	if (模式 < 3) {
		const 件 = 随机.抽样(模型.可重复);
		if (件 !== undefined && 解.重复[件] !== 0 && 状态.部件码[件] <= 31)
			return { 重复: [件, 1 + ((解.重复[件] + 随机.范围(2)) % 3)] };
		return;
	}
	if (模式 === 3 || 模式 === 92) return 交换键位(状态, 随机);
	if (模式 === 4) {
		const h = 随机.抽样(模型.可换候选);
		if (h === undefined) return;
		const r = 随机.抽样(数据.候选[h]);
		if (r !== undefined && 是小集合(状态.键[r])) return { 选根: [h, r] };
		return;
	}
	if (模式 >= 5 && 模式 < 9 && 模型.可取整件根.length) {
		const 件 = 模型.可取整件根[随机.范围(模型.可取整件根.length)];
		const 根 = 数据.部件[件].整件根;
		if (根 !== null && 键域包含("complement", 状态.键[根]))
			return { 重复: [件, 解.重复[件] === 0 ? 1 : 0] };
		return;
	}
	let r: number | undefined;
	if (模式 < 50) {
		const 对 = 随机.抽样(邻域.字对);
		if (对 && 状态.字码[对[0]] && 状态.字码[对[0]] === 状态.字码[对[1]]) {
			const 侧 = 随机.范围(2);
			const 起 = 随机.范围(3);
			for (let i = 0; i < 3; i++) {
				const 位 = (起 + i) % 3;
				const 左 = 取码位置(状态, 对[侧], 位);
				const 右 = 取码位置(状态, 对[1 - 侧], 位);
				if (!左) continue;
				if (模式 < 28 && 左.件 !== undefined && 左.件 !== 右?.件) {
					const 动作 = 拆分提议(状态, 左.件, 左.位, 邻域, 预算, 随机);
					if (动作) return 动作;
				}
				if (左.根 === undefined || 左.根 === 右?.根) continue;
				// 只沿本字独有的归并分支向上改键，同时改变两侧的共同祖先无法解开此重码。
				const 共享 = new Set<number>();
				let 另一根 = 右?.根;
				while (另一根 !== undefined) {
					共享.add(另一根);
					const 项: 布局 = 数据.根[另一根].空间[解.安排[另一根]];
					另一根 = 项.类别 === "归并" ? 项.目标 : undefined;
				}
				if (共享.has(左.根)) continue;
				r = 左.根;
				while (r !== undefined) {
					const 项: 布局 = 数据.根[r].空间[解.安排[r]];
					if (项.类别 !== "归并" || 共享.has(项.目标) || 随机.范围(4) === 0)
						break;
					r = 项.目标;
				}
				break;
			}
		}
	}
	r ??= 随机.抽样(模式 < 58 ? 模型.可变根 : 邻域.启用根);
	if (r === undefined) return;
	if (模式 === 91) return 更换代表(状态, r, 随机);
	const 空间 = 数据.根[r].空间;
	const 基础数 = 数据.输入.roots[r].space.length;
	const 新 =
		模式 >= 94 && 空间[0].类别 === "关闭" && 是小集合(状态.键[r])
			? 0
			: 随机.范围(随机.范围(2) ? 基础数 : 空间.length);
	return 改根(状态, r, 新, 邻域.启用根, 预算, 随机);
}
interface 搜索参数 {
	起点?: FeihuaDecision;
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
	const 评分倍率 = 不加权 ? 1 : 1000;
	const 随机 = new 随机数(种子);
	let 解 = 参数.起点 && 复制决策(参数.起点);
	for (let 尝试 = 0; !解 && Date.now() < 截止; 尝试++)
		解 = 模型数据.冷启动(随机, 尝试);
	if (!解) return;

	let 状态 = new 搜索状态(模型数据, 解);
	let 最好: 记录 | undefined;
	let 阶段 = -1;
	let 邻域: ReturnType<typeof 搜索邻域> | undefined;
	let 步数 = 0;
	const 升温轮数 =
		2 + Math.max(0, Math.floor(Math.log2((截止 - 开始) / 30000)));
	const 开局占比 = 参数.起点 ? 0 : 0.34;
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
		const 进度 = (Date.now() - 开始) / (截止 - 开始);
		const 轮次 =
			进度 < 开局占比
				? 进度 / 开局占比
				: 进度 < 0.8
					? 1 + ((进度 - 开局占比) / (0.8 - 开局占比)) * 升温轮数
					: 1 + 升温轮数 + (进度 - 0.8) / 0.2;
		const 新阶段 = Math.floor(轮次);
		if (新阶段 !== 阶段) {
			if (最好) 广播(最好);
			const 公布 = 读榜();
			if (公布 && (!最好 || 公布.分数 < 最好.分数)) 最好 = 公布;
			if (阶段 >= 0 && 最好) 状态 = new 搜索状态(模型数据, 复制决策(最好.解));
			阶段 = 新阶段;
			步数 = 0;
		}
		const 高温 =
			阶段 === 0 ? 3 : 阶段 > 升温轮数 ? 0.44 : 参数.起点 ? 1.25 : 1.55;
		const 温度 = 高温 * (0.075 / 高温) ** (轮次 - 阶段);
		if (!邻域 || 步数 % 1024 === 0) 邻域 = 搜索邻域(状态);
		for (let i = 0; i < 64 && Date.now() < 截止; i++, 步数++) {
			const 动作 = 提议(状态, 邻域, 预算, 随机);
			if (!动作) continue;
			状态.试算(动作, 随机, (指标) => {
				const 超限 = 超额(指标, 预算);
				const 原超限 = 超额(状态.指标, 预算);
				if (超限 > 原超限) return false;
				const 差 = 评分倍率 * (指标.分数 - 状态.指标.分数);
				return 超限 < 原超限 || 差 <= 0 || 随机.小数() < Math.exp(-差 / 温度);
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
  --init <file>              从当前格式的可行解热启动
  --unweighted               仅优化不加权全码选重数
  --length-weight <n>        探索用均衡码长系数（默认 ${默认码长系数}）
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
			init: { type: "string" },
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
	let 起点: FeihuaDecision | undefined;
	if (values.init) {
		const 起始 = analyzeSolution(resolve(values.init), 数据);
		if (!起始.ok) throw Error(`初始解无效：${起始.error}`);
		起点 = 起始.analysis.决策;
	}
	const 开始 = Date.now();
	const 最好 = await 并行搜索(
		{ 数据, 起点, 码长系数, 不加权, 种子, 预算, 开始, 截止: 开始 + 秒 * 1000 },
		线程数,
	);
	if (!最好) throw Error("限时内未找到满足 A 区声母归并和三项字根预算约束的解");

	const 最终状态 = new 搜索状态(new 模型(数据, 码长系数, 不加权), 最好.解);
	const 码表指标 = 不加权 ? 最终状态.指标 : 最好;
	const 简长 = 最终状态.导出简码();
	mkdirSync(dirname(输出), { recursive: true });
	const 临时 = `${输出}.${process.pid}.tmp`;
	try {
		writeFileSync(临时, JSON.stringify(导出解(数据, 最好.解, 简长), null, 2));
		const 结果 = analyzeSolution(临时, 数据);
		if (!结果.ok) throw Error(`求解结果核验失败：${结果.error}`);
		const { analysis } = 结果;
		if (
			analysis.重码 !== 最好.重码 ||
			Math.abs(analysis.字频序加权选重率 - 码表指标.频序选重率) > 1e-9 ||
			Math.abs(analysis.平均码长 - 码表指标.平均码长) > 1e-9 ||
			Math.abs(analysis.均衡码长 - 码表指标.均衡码长) > 1e-9 ||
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
		`分数 ${最好.分数.toFixed(6)}，频序加权选重率 ${(100 * 最终状态.指标.频序选重率).toFixed(4)}%，选重数 ${最好.重码}，平均码长 ${最终状态.指标.平均码长.toFixed(4)}，均衡码长 ${最终状态.指标.均衡码长.toFixed(4)}，B ${最好.小组} 组 ${最好.小根} 根，补例外 ${最好.补组}，${线程数} 线程，总耗时 ${((Date.now() - 载入开始) / 1000).toFixed(3)} 秒，解文件 ${输出}`,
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
