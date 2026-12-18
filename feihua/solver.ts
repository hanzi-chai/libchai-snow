import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
	isMainThread,
	parentPort,
	Worker,
	workerData,
} from "node:worker_threads";
import {
	analyzeSolution,
	COMPLEMENT_GROUP_LIMIT,
	type FeihuaData,
	type FeihuaDecision,
	loadData,
	SMALL_GROUP_LIMIT,
	SMALL_ROOT_LIMIT,
	一级简码码长,
	冲突相容,
	取条目权重,
	取根键,
	取键名键,
	可行扩展选项,
	均衡一级简码码长,
	大集合键码,
	字源强组合法,
	导出解,
	强归并组合法,
	扩展首根键,
	拼全码,
	拼词码,
	按声键加载,
	无根,
	是声母锚点,
	是小集合,
	是无理根,
	最优拆分选项,
	混合重码率,
	码长,
	计算单键组数两倍,
	计算首键最优简码,
	键号,
	键域包含,
} from "./score.ts";

type 来源 = FeihuaData["字"][number]["来源"][number];
type 布局 = FeihuaData["根"][number]["空间"][number];
type 数组 = number[] | Uint8Array | Uint16Array | Uint32Array;
type 修改 = [number, number];

interface 编码指标 {
	重码: number;
	单字指数重码率: number;
	均衡码长: number;
	平均码长: number;
}
interface 指标 extends 编码指标 {
	词重码率: number;
	分数: number;
	小组: number;
	小根: number;
	补组: number;
}
interface 记录 extends 指标 {
	声键: Record<string, string>;
	解: FeihuaDecision;
}
type 预算 = Pick<指标, "小组" | "小根" | "补组">;

interface 动作 {
	安排?: 修改[];
	拆分?: 修改;
	键名?: 修改;
	换扩展拆分?: number;
}

const 默认预算: 预算 = {
	小组: SMALL_GROUP_LIMIT,
	小根: SMALL_ROOT_LIMIT,
	补组: COMPLEMENT_GROUP_LIMIT,
};
const 种子步长 = 0x9e3779b97f4a7c15n;
const 空编码指标 = (): 编码指标 => ({
	重码: 0,
	单字指数重码率: 0,
	均衡码长: 0,
	平均码长: 0,
});

function 取混合率(项: 指标) {
	return 混合重码率(项.单字指数重码率, 项.词重码率);
}

function 纪录更优(甲: 指标, 乙: 指标, 选重优先: boolean) {
	const 长差 = 甲.均衡码长 - 乙.均衡码长;
	const 码长差 = Math.abs(长差) > 1e-12 ? 长差 : 0;
	const 差 = 取混合率(甲) - 取混合率(乙);
	const 重差 = Math.abs(差) > 1e-12 ? 差 : 0;
	return (选重优先 ? 重差 || 码长差 : 码长差 || 重差) < 0;
}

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
		简码重码权重: 解.简码重码权重,
		安排: 解.安排.slice(),
		拆分: 解.拆分.slice(),
		键名根: 解.键名根.slice(),
		扩展拆分: 解.扩展拆分.slice(),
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
	readonly 取形词: number[][];
	readonly 零声词: number[] = [];
	readonly 权重表 = new Map<number, ReturnType<typeof 取条目权重>>();
	readonly 下游: number[][];
	readonly 根部件: number[][];
	readonly 根字: number[][];
	readonly 部件字: number[][];
	readonly 整字: number[][];
	readonly 首根部件: number[][];
	readonly 字形成字: number[][];
	readonly 根强归并组: number[][][];
	readonly 根强同键块: number[][];
	readonly 根字源强组: number[][][];
	readonly 可作键名: number[];
	readonly 可变根: number[] = [];
	readonly 成字部件: number[] = [];
	readonly 扩展同组: number[][];
	readonly 允许键: number[];
	readonly 拆分部件: Uint32Array;

	constructor(
		readonly 数据: FeihuaData,
		readonly 选重优先: boolean,
	) {
		const { 根, 部件, 字, 零声母, 冲突 } = 数据;
		this.取形词 = 字.map(() => []);
		for (const [i, 词] of 数据.词.entries()) {
			if (词.零声位) this.零声词.push(i);
			for (const 字 of [词.第二码来源, 词.第四码来源])
				if (字 >= 0) this.取形词[字].push(i);
		}
		this.下游 = 根.map(() => []);
		this.根部件 = 根.map(() => []);
		this.根字 = 根.map(() => []);
		this.部件字 = 部件.map(() => []);
		this.整字 = 部件.map(() => []);
		this.扩展同组 = 部件.map((_, 件) => [件]);
		for (const 组 of 数据.扩展约束) for (const 件 of 组) this.扩展同组[件] = 组;
		this.首根部件 = 根.map(() => []);
		this.字形成字 = 根.map(() => []);
		this.根强归并组 = 根.map(() => []);
		const 强父 = Array.from({ length: 根.length }, (_, i) => i);
		const 找强根 = (x: number): number => {
			let a = x;
			while (强父[a] !== a) a = 强父[a];
			let b = x;
			while (强父[b] !== a) {
				const 下 = 强父[b];
				强父[b] = a;
				b = 下;
			}
			return a;
		};
		for (const 组 of 数据.强归并组) {
			for (const r of 组) this.根强归并组[r].push(组);
			const 首 = 找强根(组[0]);
			for (let i = 1; i < 组.length; i++) 强父[找强根(组[i])] = 首;
		}
		const 强块表 = new Map<number, number[]>();
		for (let r = 0; r < 根.length; r++) {
			const k = 找强根(r);
			const 列 = 强块表.get(k);
			if (列) 列.push(r);
			else 强块表.set(k, [r]);
		}
		this.根强同键块 = Array.from(
			{ length: 根.length },
			(_, r) => 强块表.get(找强根(r)) ?? [r],
		);
		this.根字源强组 = 根.map(() => []);
		for (const 组 of 数据.字源强组) {
			for (const r of 组) this.根字源强组[r].push(组);
		}
		this.可作键名 = 根.flatMap((_, r) => (数据.键名声[r] >= 0 ? [r] : []));
		this.拆分部件 = new Uint32Array(冲突.掩码.length);
		this.允许键 = 根.map(({ 落键, 空间 }) => {
			let 掩码 = 空间[0]?.类别 === "关闭" ? 1 : 0;
			for (let 键 = 1; 键 <= 30; 键++) {
				if (键域包含(落键, 键)) 掩码 |= 1 << 键;
			}
			return 掩码;
		});
		// 非零声母只覆盖 19 键时，零声母在冷启动和退火中都必须占用余下的一键。
		if (零声母 !== null) {
			const 已用 = new Set(Object.values(数据.声键).map(键号));
			const 空键 = 大集合键码.find((键) => !已用.has(键));
			if (空键 !== undefined) this.允许键[零声母] &= 1 << 空键;
		}
		for (const [r, { 空间 }] of 根.entries()) {
			if (空间.length > 1) this.可变根.push(r);
			for (const 项 of 空间) {
				if (项.类别 !== "归并") continue;
				const 列表 = this.下游[项.目标];
				if (列表.at(-1) !== r) 列表.push(r);
			}
		}
		for (const 块 of 强块表.values()) {
			if (块.length < 2) continue;
			let 公共 = ~0;
			for (const r of 块) {
				if (根[r].空间[0]?.类别 !== "关闭") 公共 &= this.允许键[r];
			}
			for (const r of 块) {
				this.允许键[r] = (this.允许键[r] & 1) | (this.允许键[r] & 公共);
			}
		}
		部件.forEach(({ 拆分, 扩展拆法 }, 件) => {
			this.拆分部件.fill(件, 冲突.起点[件], 冲突.起点[件] + 拆分.length);
			const 涉根 = new Set<number>();
			for (const 分 of 拆分) for (const r of 分) 涉根.add(r);
			for (const 分 of 扩展拆法) for (const r of 分.余) 涉根.add(r);
			for (const r of 涉根) this.根部件[r].push(件);
		});
		for (const [i, 资料] of 字.entries()) {
			if (资料.字形根 !== 无根) this.字形成字[资料.字形根].push(i);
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
			if (字.length) this.成字部件.push(件);
			const 关联根 = new Set<number>();
			let 用零声首根 = false;
			for (const 分 of 部件[件].扩展拆法) {
				if (分.根 >= 0) 关联根.add(分.根);
				else if (分.首声键 === 0) 用零声首根 = true;
				if (分.需停用 !== undefined) 关联根.add(分.需停用);
			}
			if (用零声首根 && 零声母 !== null) {
				for (const i of 字) this.根字[零声母].push(i);
			}
			for (const r of 关联根) this.首根部件[r].push(件);
		}
	}

	冷启动(
		随机: 随机数,
		尝试: number,
		简码重码权重: number,
	): FeihuaDecision | undefined {
		const { 数据 } = this;
		const 安排 = new Array<number>(数据.根.length);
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
		for (const r of 数据.归并顺序) {
			const 根 = 数据.根[r];
			const 保留 = 安排[r];
			const 小区优先 = 尝试 % 4 !== 0 && 随机.范围(10) === 0;
			const 启用 = 尝试 % 4 !== 0 && 随机.范围(140) === 0;
			const 备选 = 根.空间[0].类别 === "关闭";
			let 最佳 = Infinity;
			for (const [i, 项] of 根.空间.entries()) {
				if (保留 !== undefined && i !== 保留) continue;
				const k = 取根键(根, i, 键);
				if (k === null || !(this.允许键[r] & (1 << k))) continue;
				if (
					k !== 0 &&
					this.根强归并组[r].some((组) =>
						组.some((u) => u !== r && 键[u] !== 0 && 键[u] !== k),
					)
				)
					continue;
				if (
					k !== 0 &&
					this.根字源强组[r].some((组) =>
						组.some(
							(u) =>
								u !== r &&
								键[u] !== 0 &&
								是小集合(键[u]) === 是小集合(k) &&
								键[u] !== k,
						),
					)
				)
					continue;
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
			键[r] = 取根键(根, 安排[r], 键) ?? 0;
		}
		if (数据.字.some((字) => this.无理成字叠键(字, 安排, 键))) return;
		const 零声键 = 零声母 === null ? 0 : 键[零声母];
		const 键名候选 = 大集合键码.map(() => [无根]);
		for (const r of this.可作键名) {
			const 位 = 取键名键(数据, 安排, 键, 零声键, r);
			if (位) 键名候选[大集合键码.indexOf(位)].push(r);
		}
		const 键名根 = 键名候选.map((候选) => 候选[随机.范围(候选.length)]);
		const 菜单 = 数据.部件.map((_, 件) => {
			const 选项 = 最优拆分选项(数据.部件[件], 键);
			随机.洗牌(选项);
			return { 件, 选项 };
		});
		const 选择 = 相容拆分(数据, 菜单, new BigUint64Array(数据.冲突.字数));
		if (!选择) return;
		const 拆分 = new Array<number>(菜单.length);
		for (const [件, 分] of 选择) 拆分[件] = 分;
		const 解: FeihuaDecision = {
			简码重码权重,
			安排,
			拆分,
			键名根,
			扩展拆分: 拆分.map(() => -2),
		};
		for (const 件 of this.成字部件) {
			const 组 = this.扩展同组[件];
			if (组[0] !== 件) continue;
			const 选择 = this.选扩展拆分(组, 解, 键, 随机);
			if (!选择) return;
			for (const [成员, 分] of 选择) 解.扩展拆分[成员] = 分;
		}
		for (let i = 0; i < 解.扩展拆分.length; i++) {
			if (解.扩展拆分[i] === -2) 解.扩展拆分[i] = -1;
		}
		return 解;
	}

	无理成字叠键(字: FeihuaData["字"][number], 安排: number[], 键: Uint8Array) {
		if (字.字形根 === 无根) return false;
		const 声 = 字.声 || (this.数据.零声母 === null ? 0 : 键[this.数据.零声母]);
		return 键[字.字形根] === 声 && 是无理根(this.数据, 安排, 键, 字.字形根);
	}

	需扩展拆分(件: number, 解: FeihuaDecision, 键: Uint8Array) {
		return this.整字[件].some((i) => {
			const r = this.数据.字[i].字形根;
			return (
				r === 无根 ||
				!(解.键名根.includes(r) || 是无理根(this.数据, 解.安排, 键, r))
			);
		});
	}

	选扩展拆分(
		组: number[],
		解: FeihuaDecision,
		键: Uint8Array,
		随机: 随机数,
		换?: number,
	): 修改[] | undefined {
		const 选择: 修改[] = [];
		const 菜单 = [];
		for (const 件 of 组) {
			if (!this.需扩展拆分(件, 解, 键)) {
				选择.push([件, -1]);
				continue;
			}
			const 部件 = this.数据.部件[件];
			const 选项 = 可行扩展选项(部件, 键);
			const 旧 = 解.扩展拆分[件];
			if (组.length === 1) {
				const 分 =
					件 !== 换 && 选项.includes(旧) ? 旧 : 选项[随机.范围(选项.length)];
				return [[件, 分]];
			}
			菜单.push({
				件,
				旧,
				扩展: 选项.filter((i) => i >= 0),
			});
		}
		// 直取成员不投票。新增普通成员沿用组内选择，任一成员取不到首根时一起回到基本拆分。
		const 既有 = 菜单.find(({ 旧 }) => 旧 !== -2);
		const 取首根 =
			菜单.every(({ 扩展 }) => 扩展.length > 0) &&
			(!既有 || 菜单.some(({ 件 }) => 件 === 换)
				? 随机.小数() < 0.5
				: 既有.旧 >= 0);
		for (const { 件, 旧, 扩展 } of 菜单) {
			const 分 = 取首根
				? 件 !== 换 && 扩展.includes(旧)
					? 旧
					: 随机.抽样(扩展)
				: -1;
			if (分 === undefined) return;
			选择.push([件, 分]);
		}
		return 选择;
	}

	键名安排(位: number, 键: Uint8Array) {
		const { 数据 } = this;
		const 零声键 = 数据.零声母 === null ? 0 : 键[数据.零声母];
		const 候选: 修改[] = [];
		for (const r of this.可作键名) {
			if ((数据.键名声[r] || 零声键) !== 位 || !(this.允许键[r] & (1 << 位)))
				continue;
			for (const [i, 项] of 数据.根[r].空间.entries()) {
				if (!是声母锚点(项, 数据.零声母)) continue;
				if (取根键(数据.根[r], i, 键) === 位) 候选.push([r, i]);
			}
		}
		return 候选;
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

// 各词长共用同一张表。一个词换码时，只有新旧两组的首选词频可能变化。
class 词码统计 {
	private readonly 分组 = new Map<number, Set<number>>();
	private readonly 词码: Uint32Array;
	private 选重频数 = 0;

	constructor(
		private readonly 数据: FeihuaData,
		private readonly 字码: Uint32Array,
		零声键: number,
	) {
		this.词码 = new Uint32Array(数据.词.length);
		for (let i = 0; i < 数据.词.length; i++) this.更新(i, 零声键);
	}

	get 重码率() {
		return this.选重频数 / this.数据.总词频;
	}

	private 最高频数(组: Set<number>) {
		let 最高 = 0;
		for (const i of 组) 最高 = Math.max(最高, this.数据.词[i].频数);
		return 最高;
	}

	更新(i: number, 零声键: number) {
		const 词 = this.数据.词[i];
		const 旧 = this.词码[i];
		const 新 = 拼词码(词, this.字码, 零声键);
		if (新 === 旧) return;
		if (旧) {
			const 组 = this.分组.get(旧);
			if (!组?.delete(i)) throw Error("词码索引不一致");
			if (!组.size) this.分组.delete(旧);
			else this.选重频数 -= Math.min(词.频数, this.最高频数(组));
		}
		const 组 = this.分组.get(新);
		if (组) {
			this.选重频数 += Math.min(词.频数, this.最高频数(组));
			组.add(i);
		} else this.分组.set(新, new Set([i]));
		this.词码[i] = 新;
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
	private readonly 词统计: 词码统计;
	private readonly 首权 = new Float64Array(1 << 20);
	private readonly 简码长度: Uint8Array;
	private readonly 小集合键计数: Uint8Array;
	private readonly 小集合键组两倍 = new Uint16Array(8);
	private readonly 小集合键视觉集 = Array.from(
		{ length: 8 },
		() => new Set<number>(),
	);
	private readonly 补集合直落计数: Uint8Array;
	private readonly 补集合锚点计数: Uint8Array;
	private readonly 补集合键组两倍 = new Uint16Array(22);
	private readonly 补集合直落集 = Array.from(
		{ length: 22 },
		() => new Set<number>(),
	);
	private readonly 补集合锚点集 = Array.from(
		{ length: 22 },
		() => new Set<number>(),
	);
	指标: 指标 = {
		...空编码指标(),
		词重码率: 0,
		分数: 0,
		小组: 0,
		小根: 0,
		补组: 0,
	};

	constructor(
		readonly 模型: 模型,
		readonly 解: FeihuaDecision,
	) {
		const { 数据 } = 模型;
		const 布局根数 = 数据.输入.roots.length;
		this.键 = new Uint8Array(数据.根.length);
		this.部件码 = new Uint16Array(数据.部件.length);
		this.字码 = new Uint32Array(数据.字.length);
		this.简码长度 = new Uint8Array(数据.字.length);
		this.小集合键计数 = new Uint8Array(8 * 布局根数);
		this.补集合直落计数 = new Uint8Array(22 * 布局根数);
		this.补集合锚点计数 = new Uint8Array(22 * 布局根数);
		this.已选 = new BigUint64Array(数据.冲突.字数);
		for (const r of 数据.归并顺序) {
			const 项 = 数据.根[r].空间[解.安排[r]];
			const 键 = 取根键(数据.根[r], 解.安排[r], this.键) ?? 0;
			this.键[r] = 键;
			if (r >= 布局根数 || 键 === 0) continue;
			if (是小集合(键)) {
				this.指标.小根 += 数据.根[r].权;
				const b = 键 - 1;
				const 槽 = b * 布局根数 + r;
				if (++this.小集合键计数[槽] === 1) this.小集合键视觉集[b].add(r);
			} else {
				const c = 键 - 9;
				const 槽 = c * 布局根数 + r;
				if (项.类别 === "键") {
					if (++this.补集合直落计数[槽] === 1) this.补集合直落集[c].add(r);
				} else {
					if (++this.补集合锚点计数[槽] === 1) this.补集合锚点集[c].add(r);
				}
			}
		}
		let 小集合组两倍 = 0;
		for (let b = 0; b < 8; b++) {
			const 两倍 = 计算单键组数两倍(数据, [...this.小集合键视觉集[b]]);
			this.小集合键组两倍[b] = 两倍;
			小集合组两倍 += 两倍;
		}
		this.指标.小组 = 小集合组两倍 / 2;
		let 补集合组两倍 = 0;
		for (let c = 0; c < 22; c++) {
			const 锚 = this.补集合锚点集[c];
			const 待盖: number[] = [];
			for (const v of this.补集合直落集[c]) {
				if (!锚.has(v)) 待盖.push(v);
			}
			const 两倍 = 计算单键组数两倍(数据, 待盖, 锚);
			this.补集合键组两倍[c] = 两倍;
			补集合组两倍 += 两倍;
		}
		this.指标.补组 = 补集合组两倍 / 2;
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
		this.词统计 = new 词码统计(
			数据,
			this.字码,
			数据.零声母 === null ? 0 : this.键[数据.零声母],
		);
		this.指标.词重码率 = this.词统计.重码率;
		for (let 声 = 1; 声 < this.声母组.length; 声++) {
			const 分组 = this.选简码并评分(声);
			this.分组指标[声] = 分组;
			this.指标.重码 += 分组.重码;
			this.指标.单字指数重码率 += 分组.单字指数重码率;
			this.指标.均衡码长 += 分组.均衡码长;
			this.指标.平均码长 += 分组.平均码长;
		}
		this.指标.分数 = this.取分数(this.指标);
	}

	private 取分数(指标: 指标) {
		if (this.模型.选重优先) return 取混合率(指标);
		return 指标.均衡码长;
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

	private 选简码并评分(声: number): 编码指标 {
		const 条目 = this.声母组[声];
		const 指标 = 空编码指标();
		if (!条目.size) return 指标;
		const { 字码, 首权, 简码长度 } = this;
		const { 字频, 频序权重 } = this.取权重();
		计算首键最优简码(
			条目,
			this.模型.数据,
			字码,
			字频,
			频序权重,
			简码长度,
			this.解.简码重码权重,
		);
		for (const i of 条目) 首权[字码[i]] = -1;
		for (const i of 条目) {
			const 码 = 字码[i];
			const 简长 = 简码长度[i];
			const 实长 = 简长 || 码长(码);
			指标.均衡码长 += 字频[i] * (简长 === 1 ? 均衡一级简码码长 : 实长);
			指标.平均码长 += 字频[i] * (简长 === 1 ? 一级简码码长 : 实长);
			if (简长 === 0 || 简长 === 3) {
				if (首权[码] >= 0) {
					指标.重码++;
					指标.单字指数重码率 += Math.min(首权[码], 频序权重[i]);
				}
				首权[码] = Math.max(首权[码], 频序权重[i]);
			}
			简码长度[i] = 0;
		}
		return 指标;
	}

	private 取部件码(件: number) {
		const { 部件 } = this.模型.数据;
		const 分 = 部件[件].拆分[this.解.拆分[件]];
		let 码 = 0;
		for (let i = 0; i < Math.min(3, 分.length); i++) {
			码 |= this.键[分[i]] << (5 * i);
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
		if (
			字.字形根 !== 无根 &&
			(this.解.键名根.includes(字.字形根) ||
				是无理根(数据, this.解.安排, this.键, 字.字形根))
		) {
			形 = this.键[字.字形根];
		} else if (字.整字 === null) {
			形 =
				this.取来源键(字.来源[0]) |
				(this.取来源键(字.来源[1]) << 5) |
				(this.取来源键(字.来源[2]) << 10);
		} else {
			const 扩 = this.解.扩展拆分[字.整字];
			if (扩 >= 0) {
				const 分法 = 数据.部件[字.整字].扩展拆法[扩];
				const { 余 } = 分法;
				形 =
					扩展首根键(分法, this.键, this.键[数据.零声母]) |
					(this.键[余[0]] << 5);
				if (余.length > 1) 形 |= this.键[余[1]] << 10;
			} else {
				const 分法 = 数据.部件[字.整字].拆分[this.解.拆分[字.整字]];
				const 首键 = this.键[分法[0]];
				形 = 首键;
				if (分法.length >= 2) {
					形 |= this.键[分法[1]] << 5;
					if (分法.length >= 3) 形 |= this.键[分法[2]] << 10;
				} else {
					形 |= 首键 << 5;
				}
			}
		}
		return 拼全码(声, 形);
	}

	记录(): 记录 {
		return { ...this.指标, 声键: this.模型.数据.声键, 解: 复制决策(this.解) };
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
		const 需检查整字 = new Set<number>();
		const 标记成字 = (r: number) => {
			for (const i of 模型.字形成字[r]) {
				受影响字.add(i);
				const 件 = 数据.字[i].整字;
				if (件 !== null) 需检查整字.add(件);
			}
		};
		const 声母改动: Array<[number, number, number]> = [];
		const 小键集改动: Array<[number, number, boolean]> = [];
		const 补键集改动: Array<[number, boolean, number, boolean]> = [];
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
			for (let i = 小键集改动.length - 1; i >= 0; i--) {
				const [b, 视, 加] = 小键集改动[i];
				if (加) this.小集合键视觉集[b].delete(视);
				else this.小集合键视觉集[b].add(视);
			}
			for (let i = 补键集改动.length - 1; i >= 0; i--) {
				const [c, 直落, 视, 加] = 补键集改动[i];
				const 集 = 直落 ? this.补集合直落集[c] : this.补集合锚点集[c];
				if (加) 集.delete(视);
				else 集.add(视);
			}
			for (const 编号 of 翻转) 切换拆分位(this.已选, 编号);
			for (const [字, 旧声, 新声] of 声母改动) {
				if (新声) this.声母组[新声].delete(字);
				if (旧声) this.声母组[旧声].add(字);
			}
			return undefined;
		};

		if (动作.安排?.length) {
			const 布局根数 = 数据.输入.roots.length;
			const 旧安排 = new Map<number, number>();
			const 待更新 = new Set<number>();
			for (const [r, i] of 动作.安排) {
				if (解.安排[r] === i) continue;
				旧安排.set(r, 解.安排[r]);
				写(解.安排, r, i);
				待更新.add(r);
			}
			if (待更新.has(零声母)) {
				// 零声母换键还会改变所有可归并到它的字根的裸键禁位。
				for (const p of 模型.下游[零声母]) 待更新.add(p);
			}
			let 脏小键 = 0;
			let 脏补键 = 0;
			for (const r of [...待更新].sort(
				(a, b) => Number(b === 零声母) - Number(a === 零声母),
			)) {
				const 键 = 取根键(数据.根[r], 解.安排[r], this.键);
				if (键 === null || !(模型.允许键[r] & (1 << 键))) return 回退();
				const 旧 = this.键[r];
				// 同键改安排也可改变本根成字的无理身份。
				标记成字(r);
				if (r < 布局根数) {
					const 旧补 = 旧 >= 9;
					const 新补 = 键 >= 9;
					const 旧直落 =
						数据.根[r].空间[旧安排.get(r) ?? 解.安排[r]].类别 === "键";
					const 新直落 = 数据.根[r].空间[解.安排[r]].类别 === "键";
					if ((旧补 || 新补) && (旧 !== 键 || 旧直落 !== 新直落)) {
						if (旧补) {
							const c = 旧 - 9;
							const 槽 = c * 布局根数 + r;
							const 计数 = 旧直落 ? this.补集合直落计数 : this.补集合锚点计数;
							const 集 = 旧直落 ? this.补集合直落集[c] : this.补集合锚点集[c];
							const 新计 = 计数[槽] - 1;
							写(计数, 槽, 新计);
							if (新计 === 0) {
								集.delete(r);
								补键集改动.push([c, 旧直落, r, false]);
								脏补键 |= 1 << c;
							}
						}
						if (新补) {
							const c = 键 - 9;
							const 槽 = c * 布局根数 + r;
							const 计数 = 新直落 ? this.补集合直落计数 : this.补集合锚点计数;
							const 集 = 新直落 ? this.补集合直落集[c] : this.补集合锚点集[c];
							const 新计 = 计数[槽] + 1;
							写(计数, 槽, 新计);
							if (新计 === 1) {
								集.add(r);
								补键集改动.push([c, 新直落, r, true]);
								脏补键 |= 1 << c;
							}
						}
					}
				}
				if (键 === 旧) continue;
				写(this.键, r, 键);
				for (const 件 of 模型.首根部件[r]) 需检查整字.add(件);
				const 旧小 = 是小集合(旧);
				const 新小 = 是小集合(键);
				if (r < 布局根数) {
					指标.小根 += (Number(新小) - Number(旧小)) * 数据.根[r].权;
					if (旧小) {
						const b = 旧 - 1;
						const 槽 = b * 布局根数 + r;
						const 新计 = this.小集合键计数[槽] - 1;
						写(this.小集合键计数, 槽, 新计);
						if (新计 === 0) {
							this.小集合键视觉集[b].delete(r);
							小键集改动.push([b, r, false]);
							脏小键 |= 1 << b;
						}
					}
					if (新小) {
						const b = 键 - 1;
						const 槽 = b * 布局根数 + r;
						const 新计 = this.小集合键计数[槽] + 1;
						写(this.小集合键计数, 槽, 新计);
						if (新计 === 1) {
							this.小集合键视觉集[b].add(r);
							小键集改动.push([b, r, true]);
							脏小键 |= 1 << b;
						}
					}
				}
				if (旧小 || 新小) {
					for (const 件 of 模型.根部件[r]) {
						受影响件.add(件);
						需检查整字.add(件);
						if (旧小 !== 新小) 需检查拆分.add(件);
					}
				}
				for (const 字 of 模型.根字[r]) 受影响字.add(字);
			}
			if (脏小键 !== 0) {
				for (let b = 0; b < 8; b++) {
					if ((脏小键 & (1 << b)) === 0) continue;
					const 两倍 = 计算单键组数两倍(数据, [...this.小集合键视觉集[b]]);
					写(this.小集合键组两倍, b, 两倍);
				}
				let 总两倍 = 0;
				for (let b = 0; b < 8; b++) 总两倍 += this.小集合键组两倍[b];
				指标.小组 = 总两倍 / 2;
			}
			if (脏补键 !== 0) {
				for (let c = 0; c < 22; c++) {
					if ((脏补键 & (1 << c)) === 0) continue;
					const 锚 = this.补集合锚点集[c];
					const 待盖: number[] = [];
					for (const v of this.补集合直落集[c]) {
						if (!锚.has(v)) 待盖.push(v);
					}
					const 两倍 = 计算单键组数两倍(数据, 待盖, 锚);
					写(this.补集合键组两倍, c, 两倍);
				}
				let 补总两倍 = 0;
				for (let c = 0; c < 22; c++) 补总两倍 += this.补集合键组两倍[c];
				指标.补组 = 补总两倍 / 2;
			}
			if (!同笔合法(数据, this.键)) return 回退();
			for (const r of 待更新) {
				for (const 组 of 模型.根强归并组[r]) {
					if (!强归并组合法(组, this.键)) return 回退();
				}
				for (const 组 of 模型.根字源强组[r]) {
					if (!字源强组合法(组, this.键)) return 回退();
				}
			}
		}
		if (动作.键名 || 动作.安排?.length) {
			const 零声键 = this.键[零声母];
			for (const [i, 位] of 大集合键码.entries()) {
				const 旧 = 解.键名根[i];
				let r = 动作.键名?.[0] === i ? 动作.键名[1] : 旧;
				if (r !== 无根 && 取键名键(数据, 解.安排, this.键, 零声键, r) !== 位) {
					if (动作.键名?.[0] === i) return 回退();
					r = 无根;
				}
				if (旧 !== r) {
					写(解.键名根, i, r);
					if (旧 !== 无根) 标记成字(旧);
					if (r !== 无根) 标记成字(r);
				}
			}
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
				const 选项 = 最优拆分选项(数据.部件[件], this.键);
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
				需检查整字.add(件);
				写(解.拆分, 件, 分);
				翻(数据.冲突.起点[件] + 分);
				受影响件.add(件);
			}
		}

		if (动作.换扩展拆分 !== undefined) 需检查整字.add(动作.换扩展拆分);
		for (const 件 of 需检查整字) {
			if (!模型.整字[件].length) continue;
			const 选择 = 模型.选扩展拆分(
				模型.扩展同组[件],
				解,
				this.键,
				随机,
				动作.换扩展拆分,
			);
			if (!选择) return 回退();
			for (const [成员, 新] of 选择) {
				需检查整字.delete(成员);
				写(解.扩展拆分, 成员, 新);
				for (const i of 模型.整字[成员]) 受影响字.add(i);
			}
		}
		for (const 件 of 受影响件) {
			const 新 = this.取部件码(件);
			if (新 === this.部件码[件]) continue;
			写(this.部件码, 件, 新);
			for (const 字 of 模型.部件字[件]) 受影响字.add(字);
		}
		const 受影响声 = new Set<number>();
		const 形键变化: number[] = [];
		for (const 字 of 受影响字) {
			if (模型.无理成字叠键(数据.字[字], 解.安排, this.键)) return 回退();
			const 新 = this.取字码(字);
			const 旧 = this.字码[字];
			if (新 === 旧) continue;
			if ((新 ^ 旧) & (31 << 5)) 形键变化.push(字);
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
		const 新零声键 = 零声母 === null ? 0 : this.键[零声母];
		if (新零声键 !== 旧零声键) {
			for (let 声 = 1; 声 < this.声母组.length; 声++) 受影响声.add(声);
		}
		const 新指标: Array<[number, 编码指标]> = [];
		for (const 声 of 受影响声) {
			const 旧 = this.分组指标[声];
			const 新 = this.选简码并评分(声);
			指标.重码 += 新.重码 - 旧.重码;
			指标.单字指数重码率 += 新.单字指数重码率 - 旧.单字指数重码率;
			指标.均衡码长 += 新.均衡码长 - 旧.均衡码长;
			指标.平均码长 += 新.平均码长 - 旧.平均码长;
			新指标.push([声, 新]);
		}
		const 更新词 = (零声键: number) => {
			for (const 字 of 形键变化)
				for (const i of 模型.取形词[字]) this.词统计.更新(i, 零声键);
			if (新零声键 !== 旧零声键)
				for (const i of 模型.零声词) this.词统计.更新(i, 零声键);
		};
		更新词(新零声键);
		指标.词重码率 = this.词统计.重码率;
		指标.分数 = this.取分数(指标);
		if (接受(指标)) {
			this.指标 = 指标;
			for (const [声, 分组] of 新指标) this.分组指标[声] = 分组;
		} else {
			回退();
			更新词(旧零声键);
		}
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
	if (
		字.字形根 !== 无根 &&
		(解.键名根.includes(字.字形根) ||
			是无理根(数据, 解.安排, 状态.键, 字.字形根))
	)
		return 位 === 0 ? { 根: 字.字形根 } : undefined;
	if (件 === null) {
		const 源 = 字.来源[位];
		if (源.类别 === "空") return;
		if (源.类别 === "根") return { 根: 源.根 };
		件 = 源.部件;
		位 = 源.偏移;
	} else {
		const 扩 = 解.扩展拆分[件];
		if (扩 >= 0) {
			const 分法 = 数据.部件[件].扩展拆法[扩];
			if (位 === 0) return 分法.根 >= 0 ? { 根: 分法.根 } : undefined;
			return 位 <= 分法.余.length ? { 根: 分法.余[位 - 1] } : undefined;
		}
		const 分 = 数据.部件[件].拆分[解.拆分[件]];
		const r = 分[位] ?? (分.length === 1 && 位 === 1 ? 分[0] : undefined);
		return { 件, 位, 根: r };
	}
	const 分 = 数据.部件[件].拆分[解.拆分[件]];
	return { 件, 位, 根: 分[位] };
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
	const 缺组 =
		!小 &&
		根 !== 数据.零声母 &&
		字根.空间[新].类别 === "键" &&
		(旧.类别 !== "键" || 是小集合(旧.键)) &&
		指标.补组 >= 预算.补组;
	const 缺根 = 小 && !是小集合(键[根]) && 指标.小根 + 字根.权 > 预算.小根;
	const 安排: 修改[] = [[根, 新]];
	const 强块 = 状态.模型.根强同键块[根];
	const 已改 = new Set<number>([根]);
	if (新键 !== 0 && 强块.length > 1) {
		const 零声键 = 数据.零声母 === null ? 0 : 键[数据.零声母];
		for (const u of 强块) {
			if (u === 根 || 键[u] === 0 || 键[u] === 新键) continue;
			const 空间 = 数据.根[u].空间;
			let 备 = -1;
			if (!小) {
				// 补集合优先通过声母锚点随行，避免占补组额度。
				备 = 空间.findIndex(
					(v) =>
						(v.类别 === "声" && v.键 === 新键) ||
						(v.类别 === "归并" && v.目标 === 数据.零声母 && 零声键 === 新键),
				);
			}
			if (备 < 0) {
				备 = 空间.findIndex(
					(v, idx) =>
						v.类别 === "键" &&
						v.键 === 新键 &&
						取根键(数据.根[u], idx, 键) === 新键,
				);
			}
			if (备 < 0) return;
			安排.push([u, 备]);
			已改.add(u);
		}
	}
	if (!缺组 && !缺根) return { 安排 };
	for (let i = 0; i < 32; i++) {
		const r = 随机.抽样(启用根);
		if (
			r === undefined ||
			已改.has(r) ||
			r === 数据.零声母 ||
			状态.模型.根强同键块[r].length > 1
		)
			continue;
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
	const { 拆分, 拆分优先级, 框内拆分 } = 数据.部件[件];
	const 当前 = 解.拆分[件];
	const 常规 =
		当前 === 框内拆分 ? 最优拆分选项(数据.部件[件], 状态.键)[0] : 当前;
	const 上限 = 拆分优先级[常规];
	let 末 = 常规 + 1;
	while (拆分优先级[末] === 上限) 末++;
	const 追加框 =
		框内拆分 !== undefined && 框内拆分 >= 末 && 拆分[当前].length === 2;
	const 数量 = 末 + Number(追加框);
	const 起 = 随机.范围(数量);
	for (let i = 0; i < Math.min(32, 数量); i++) {
		const 序 = (起 + i) % 数量;
		const 目标 = 序 === 末 && 追加框 ? 框内拆分 : 序;
		const 分 = 拆分[目标];
		if (分[位] === 拆分[当前][位]) continue;
		const 缺失 = 分.filter((r) => !是小集合(状态.键[r]));
		if (!缺失.length) return { 拆分: [件, 目标] };
		const r = 缺失[0];
		if (!缺失.every((x) => x === r)) continue;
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
	if (模式 === 0 || 模式 === 92) return 交换键位(状态, 随机);
	if (模式 < 6) {
		const i = 随机.范围(大集合键码.length);
		const 候选 = 模型.键名安排(大集合键码[i], 状态.键);
		const 替代 = 随机.抽样([...候选, null]);
		if (!替代) return 解.键名根[i] === 无根 ? undefined : { 键名: [i, 无根] };
		if (替代[0] !== 解.键名根[i]) return { 键名: [i, 替代[0]], 安排: [替代] };
		return;
	}
	if (模式 < 13) return { 换扩展拆分: 随机.抽样(模型.成字部件) };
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
	const 空间 = 数据.根[r].空间;
	const 新 =
		模式 >= 94 && 空间[0].类别 === "关闭" && 是小集合(状态.键[r])
			? 0
			: 随机.范围(空间.length);
	return 改根(状态, r, 新, 邻域.启用根, 预算, 随机);
}
interface 搜索参数 {
	起点?: FeihuaDecision;
	简码重码权重: number;
	数据: FeihuaData;
	选重优先: boolean;
	种子: bigint;
	预算: 预算;
	开始: number;
	截止: number;
}

// 自由模式每个冷启动线程独立抽样，优先选择各首键字数较均衡的分组。
// 先让 20 个键各有一个声母，其余五个可任意同键。退火时零声母仍可移动。
function 抽取声键(数据: FeihuaData, 随机: 随机数) {
	const 声母 = [...Object.keys(数据.声键), "0"];
	const 键列 = [...new Set(Object.values(数据.声键))];
	const 字数 = 声母.map(
		(声) => 数据.冻结.chars.filter((字) => 字.initials.includes(声)).length,
	);
	const 顺序 = 声母.map((_, i) => i);
	let 最低 = Infinity;
	let 最佳 = 数据.声键;
	for (let i = 0; i < 128; i++) {
		随机.洗牌(顺序);
		const 合计 = 键列.map(() => 0);
		const 声键: Record<string, string> = {};
		for (const [j, 号] of 顺序.entries()) {
			const 位 = j < 键列.length ? j : 随机.范围(键列.length);
			合计[位] += 字数[号];
			if (声母[号] !== "0") 声键[声母[号]] = 键列[位];
		}
		const 值 = 合计.reduce((和, n) => 和 + n * n, 0);
		if (值 < 最低) {
			最低 = 值;
			最佳 = 声键;
		}
	}
	return 按声键加载(数据.冻结, 最佳);
}

async function 搜索(
	参数: 搜索参数,
	广播: (记录: 记录) => void,
	读榜: () => 记录 | undefined,
): Promise<记录 | undefined> {
	const { 数据, 选重优先, 种子, 预算, 开始, 截止 } = 参数;
	const 评分倍率 = 选重优先 ? 10000 : 1000;
	const 随机 = new 随机数(种子);
	const 独立布局 = !参数.起点;
	const 模型数据 = new 模型(独立布局 ? 抽取声键(数据, 随机) : 数据, 选重优先);
	let 解 = 参数.起点 && 复制决策(参数.起点);
	if (解) 解.简码重码权重 = 参数.简码重码权重;
	for (let 尝试 = 0; !解 && Date.now() < 截止; 尝试++)
		解 = 模型数据.冷启动(随机, 尝试, 参数.简码重码权重);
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
			(最好 === undefined || 纪录更优(指标, 最好, 选重优先))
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
			const 公布 = 独立布局 ? undefined : 读榜();
			if (公布 && (!最好 || 纪录更优(公布, 最好, 选重优先))) 最好 = 公布;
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
						const 线程 = new Worker(import.meta.filename, {
							workerData: {
								...参数,
								种子: BigInt.asUintN(64, 参数.种子 + BigInt(i) * 种子步长),
							},
						});
						线程组.add(线程);
						线程.on("message", ({ 类型, 记录 }: 消息) => {
							if (
								记录 &&
								(最好 === undefined || 纪录更优(记录, 最好, 参数.选重优先))
							) {
								最好 = 记录;
								if (参数.起点)
									for (const 邻 of 线程组)
										if (邻 !== 线程) 邻.postMessage(记录);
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
  --input <file>             输入（默认 feihua/output/input.json）
  --problem-dir <dir>        从问题目录读取 output/input.json
  -o, --output <file>        输出（默认 feihua/output/solution.json）
  --seconds <sec>            搜索时限（默认 60 秒，别名 --time-budget）
  -t, --threads <N>          搜索线程数（默认可用并行度）
  --seed <uint64>            随机种子（默认 42）
  --init <file>              从当前格式的可行解热启动
  --lambda <number>          自动简码的全局重码权重（冷启动默认 3，热启动默认沿用解中值）
  --collision-first          优先降低混合重码率，同分时取均衡码长较短的解
  --small-budget <N>         小集合组数上限（默认 50）
  --small-root-budget <N>    小集合根数上限（默认 150）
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
			"problem-dir": { type: "string" },
			output: { type: "string", short: "o" },
			seconds: { type: "string" },
			"time-budget": { type: "string" },
			threads: { type: "string", short: "t" },
			seed: { type: "string" },
			"collision-first": { type: "boolean" },
			init: { type: "string" },
			lambda: { type: "string" },
			"small-budget": { type: "string" },
			"small-root-budget": { type: "string" },
			"complement-budget": { type: "string" },
		},
	});
	if (values.help) {
		console.log(用法);
		return;
	}
	if (values.input !== undefined && values["problem-dir"] !== undefined) {
		throw Error("--input 与 --problem-dir 只能指定一个");
	}
	const 问题目录 = values["problem-dir"] ?? import.meta.dirname;
	const 输入 = resolve(values.input ?? join(问题目录, "output/input.json"));
	const 输出 = resolve(
		values.output ?? join(import.meta.dirname, "output/solution.json"),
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
		小组: 读取整数(
			"small-budget",
			values["small-budget"],
			默认预算.小组,
			0,
			SMALL_GROUP_LIMIT,
		),
		小根: 读取整数(
			"small-root-budget",
			values["small-root-budget"],
			默认预算.小根,
			0,
			SMALL_ROOT_LIMIT,
		),
		补组: 读取整数(
			"complement-budget",
			values["complement-budget"],
			默认预算.补组,
			0,
			COMPLEMENT_GROUP_LIMIT,
		),
	};
	const 载入开始 = Date.now();
	const 选重优先 = values["collision-first"] ?? false;
	let 数据 = loadData(输入);
	console.log(`载入输入：${((Date.now() - 载入开始) / 1000).toFixed(3)} 秒`);
	let 起点: FeihuaDecision | undefined;
	if (values.init) {
		const 起始 = analyzeSolution(resolve(values.init), 数据);
		if (!起始.ok) throw Error(`初始解无效：${起始.error}`);
		数据 = 起始.data;
		起点 = 起始.analysis.决策;
	}
	const 简码重码权重 =
		values.lambda === undefined
			? (起点?.简码重码权重 ?? 3)
			: Number(values.lambda);
	if (
		values.lambda?.trim() === "" ||
		!Number.isFinite(简码重码权重) ||
		简码重码权重 < 0
	)
		throw Error("--lambda 须为非负有限数");
	const 开始 = Date.now();
	const 最好 = await 并行搜索(
		{
			数据,
			起点,
			简码重码权重,
			选重优先,
			种子,
			预算,
			开始,
			截止: 开始 + 秒 * 1000,
		},
		线程数,
	);
	if (!最好) throw Error("限时内未找到满足全部硬约束的解");

	数据 = 按声键加载(数据.冻结, 最好.声键);
	const 最终状态 = new 搜索状态(new 模型(数据, 选重优先), 最好.解);
	mkdirSync(dirname(输出), { recursive: true });
	const 临时 = `${输出}.${process.pid}.tmp`;
	let 实际选重数 = 0;
	let 全码选重数 = 0;
	try {
		writeFileSync(临时, JSON.stringify(导出解(数据, 最好.解), null, 2));
		const 结果 = analyzeSolution(临时, 数据);
		if (!结果.ok) throw Error(`求解结果核验失败：${结果.error}`);
		const { analysis } = 结果;
		if (
			analysis.实际选重数 !== 最好.重码 ||
			Math.abs(analysis.单字指数重码率 - 最好.单字指数重码率) > 1e-9 ||
			Math.abs(analysis.词重码率 - 最好.词重码率) > 1e-9 ||
			Math.abs(analysis.均衡平均码长 - 最好.均衡码长) > 1e-9 ||
			Math.abs(analysis.平均码长 - 最好.平均码长) > 1e-9 ||
			analysis.小集合组数 !== 最好.小组 ||
			analysis.小集合根数 !== 最好.小根 ||
			analysis.补集合例外组数 !== 最好.补组
		) {
			throw Error("求解结果的增量统计与独立评分不一致");
		}
		实际选重数 = analysis.实际选重数;
		全码选重数 = analysis.全码选重数;
		renameSync(临时, 输出);
	} finally {
		rmSync(临时, { force: true });
	}
	console.log(
		`混合重码率 ${取混合率(最好).toFixed(8)}（单字指数 ${最好.单字指数重码率.toFixed(8)}，词 ${最好.词重码率.toFixed(8)}），实际选重数 ${实际选重数}，全码选重数 ${全码选重数}，均衡平均码长 ${最终状态.指标.均衡码长.toFixed(4)}，平均码长 ${最终状态.指标.平均码长.toFixed(4)}，小集合 ${最好.小组} 组 ${最好.小根} 根，补集合例外 ${最好.补组}，${线程数} 线程，总耗时 ${((Date.now() - 载入开始) / 1000).toFixed(3)} 秒，解文件 ${输出}`,
	);
}

try {
	if (!isMainThread) await 工作线程(workerData as 搜索参数);
	else if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename)
		await 主程序();
} catch (错误) {
	if (!isMainThread) throw 错误;
	console.error(错误 instanceof Error ? 错误.message : 错误);
	process.exitCode = 1;
}
