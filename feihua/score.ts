/** 飞花独立评分。直接使用冻结输入的 ID、解的实际键面和字符串编码。 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const 目标区间 = {
	character_exponential_collision_rate: [0.01, 0.02],
	word_collision_rate: [0.03, 0.04],
	balanced_average_code_length: [2.15, 2.25],
	mixed_equivalence: [0.2, 0.25],
	key_distribution_loss: [0.1, 0.2],
} as const;
type 目标值 = Record<keyof typeof 目标区间, number>;
function 聚合目标(原始目标: 目标值) {
	const 各项目标落后度 = {} as 目标值;
	for (const 名 of Object.keys(目标区间) as (keyof 目标值)[]) {
		const [理想, 可接受] = 目标区间[名];
		各项目标落后度[名] = (原始目标[名] - 理想) / (可接受 - 理想);
	}
	const 值 = Object.values(各项目标落后度);
	const 最大落后度 = Math.max(...值);
	const 温度 = 5;
	const 和 = 值.reduce((和, x) => 和 + Math.exp(温度 * (x - 最大落后度)), 0);
	return {
		综合损失: 最大落后度 + Math.log(和 / 值.length) / 温度,
		最大落后度,
		平均落后度: 值.reduce((和, x) => 和 + x, 0) / 值.length,
		各项目标落后度,
	};
}

const 二码数字 = new Set("二三四五六七八九十");
const 小集合键 = "aoeiuv;/";
const 大集合键 = "bpmfdtnlgkhjqxzcsryw";
export const 键表 = `${小集合键 + 大集合键},.`;
export const 默认声键 = Object.fromEntries([...大集合键].map((k) => [k, k]));
export const SMALL_MEMORY_COST_LIMIT = 40;
export const TOTAL_ROOT_LIMIT = 400;
const COMPLEMENT_MEMORY_COST_LIMIT = 30;
export const 均衡一级简码码长 = 1.5;

export type 英文键域 = "small" | "complement" | "full";
export type 求解字根 = {
	weak?: boolean;
	id: string;
	domain: 英文键域;
	optional?: boolean;
	fixed_key?: string;
	small_memory_free?: boolean;
	initials?: string[];
	shape_keys?: string[];
	finals?: string[];
};
type 正根拆分 = ({ root: string } | { initial: string }) & {
	rest: string[];
	preferred?: number[];
};
export type 求解扩展拆分 = 正根拆分 | { last_first: (number | null)[] };
export type 求解部件 = {
	id: string;
	splits: string[][];
	extended_splits?: 求解扩展拆分[];
};
export type 求解来源 = { root: string } | { component: string; index: number };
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
	same_stroke_roots: [string, string, string];
	same_key_groups: string[][];
	same_zone_groups: string[][];
	memory_edges: [string, string][];
	components: 求解部件[];
	extended_constraints: string[][];
	chars: 求解字[];
	words: 求解词[];
};

type 映射 = Record<string, string>;
type 解文件 = {
	initial_keys: 映射;
	assignments: 映射;
	extended_splits: Record<string, number>;
};
function 检查(条件: unknown, 消息: string): asserts 条件 {
	if (!条件) throw Error(消息);
}

function 对象(x: unknown): x is Record<string, unknown> {
	return x !== null && typeof x === "object" && !Array.isArray(x);
}

function 校验结构(x: unknown): asserts x is 解文件 {
	const 字段 = ["initial_keys", "assignments", "extended_splits"];
	检查(
		对象(x) &&
			Object.keys(x).length === 字段.length &&
			字段.every((k) => 对象(x[k])),
		`解须恰好包含三个对象 ${字段.join("、")}`,
	);
}

export function 取声母比例(频数: readonly number[]) {
	const 总频数 = 频数.reduce((总, 频) => 总 + 频, 0);
	return 频数.map((频) => (总频数 === 0 ? 1 / 频数.length : 频 / 总频数));
}

export function loadData(路径: string) {
	const 输入: 飞花输入 = JSON.parse(
		readFileSync(
			statSync(路径).isDirectory() ? join(路径, "input.json") : 路径,
			"utf8",
		),
	);
	const { chars, roots, components, words } = 输入;
	const 根表 = new Map(roots.map((r) => [r.id, r]));
	const 成字根 = new Set(chars.flatMap((c) => (c.root ? [c.root] : [])));
	const 件表 = new Map(components.map((c, 序号) => [c.id, { ...c, 序号 }]));
	const 邻居: Record<string, string[]> = Object.create(null);
	for (const r of roots) 邻居[r.id] = [];
	for (const [a, b] of 输入.memory_edges) {
		邻居[a].push(b);
		邻居[b].push(a);
	}
	const 总频数 = chars.reduce((和, c) => 和 + c.frequency, 0);
	const 指数 = chars.map((_, i) => Math.exp(-i / 2000));
	const 总权重 = 指数.reduce((a, b) => a + b, 0);
	const 字频: number[] = [],
		频序权重: number[] = [],
		当量权重: number[] = [];
	const 字 = chars.flatMap((c, i) => {
		const 占比 = 取声母比例(c.initial_counts ?? [1]);
		return c.initials.map((声母, j) => {
			字频.push((c.frequency / 总频数) * 占比[j]);
			频序权重.push((指数[i] / 总权重) * 占比[j]);
			当量权重.push(Math.exp(-i / 500) * 占比[j]);
			return { 字序号: i, 声母, 必为二码: 二码数字.has(c.char) };
		});
	});
	const 词 = [...words].sort((a, b) => b.frequency - a.frequency);
	const 总词频 = 词.reduce((和, w) => 和 + w.frequency, 0);
	const 理想 = 行表("distribution.txt").map((行) => {
		const [键, 比例, 低, 高] = 行.split("\t");
		return { 键, 目标: Number(比例) / 100, 低: Number(低), 高: Number(高) };
	});
	return {
		理想,
		输入,
		根表,
		成字根,
		件表,
		邻居,
		字,
		字频,
		频序权重,
		当量权重,
		词,
		总词频,
	};
}
export type FeihuaData = ReturnType<typeof loadData>;

const 补集合键 = `${大集合键},.`;
const 键域: Record<英文键域, string> = {
	small: 小集合键,
	complement: 补集合键,
	full: 键表,
};

function 校验声键(声键: Record<string, string>) {
	检查(
		Object.keys(声键).length === 大集合键.length,
		"initial_keys 须完整指定 20 个单字母非零声母",
	);
	检查(
		(声键.z === "f" && 声键.y === "k") || (声键.z === "k" && 声键.y === "f"),
		`声母 z、y 须与键位 f、k 一一对应：z→${声键.z}，y→${声键.y}`,
	);
	检查(
		(声键.f === "z" && 声键.k === "y") || (声键.f === "y" && 声键.k === "z"),
		`声母 f、k 须与键位 z、y 一一对应：f→${声键.f}，k→${声键.k}`,
	);
	for (const 声 of 大集合键) {
		if (!"zyfk".includes(声))
			检查(声键[声] === 声, `声母 ${声} 须留在原键：${声键[声]}`);
	}
}

export type 记忆方式 = "免计" | "声母" | "形托" | "韵母" | "无理";
function 主根成本(方式: 记忆方式, 小集合: boolean) {
	switch (方式) {
		case "免计":
		case "声母":
			return 0;
		case "形托":
			return 小集合 ? 0.25 : 0.5;
		case "韵母":
			return 0.5;
		case "无理":
			return 1;
	}
}

function 布局(data: FeihuaData, 解: 解文件) {
	const { 输入, 根表 } = data;
	const { initial_keys: 声键, assignments: 安排 } = 解;
	const { "0": 零, ...非零 } = 声键;
	校验声键(非零);
	检查(
		typeof 零 === "string" && 零.length === 1 && 大集合键.includes(零),
		"零声母须落大集合",
	);
	for (const id of Object.keys(安排))
		检查(根表.has(id) && !根表.get(id)?.fixed_key, `未知或固定字根 ${id}`);
	const 键: 映射 = Object.create(null);
	const 锚点 = new Set<string>(),
		直取根 = new Set<string>();
	const 记忆分组 = new Map<string, { 方式: 记忆方式; 附形: string[] }>();
	let 小集合记忆成本 = 0,
		补集合记忆成本 = 0,
		总字根数 = 0;
	// 先登记全部主根。附形只能引用这张表，不能互相引用。
	for (const r of 输入.roots) {
		const { id } = r;
		const 值 = r.fixed_key ?? 安排[id];
		if (值 === undefined && r.optional) continue;
		检查(typeof 值 === "string", `字根 ${id} 缺少合法安排`);
		总字根数++;
		if (值.startsWith("^")) continue;

		let 方式: 记忆方式;
		if (值.startsWith("@")) {
			const 声 = 值.slice(1);
			检查(r.initials?.includes(声), `字根 ${id} 不能使用 ${值}`);
			锚点.add(id);
			键[id] = 声键[声];
			方式 = "声母";
		} else {
			const 前缀 = 值[0];
			const k = 前缀 === "=" || 前缀 === "~" ? 值.slice(1) : 值;
			检查(k.length === 1 && 键表.includes(k), `字根 ${id} 安排无效：${值}`);
			键[id] = k;
			if (前缀 === "=") {
				检查(r.shape_keys?.includes(k), `字根 ${id} 不能用形托 ${值}`);
				方式 = "形托";
			} else if (前缀 === "~") {
				检查(r.finals?.includes(k), `字根 ${id} 不能用韵母 ${值}`);
				方式 = "韵母";
			} else 方式 = "无理";
		}
		const 在小集合 = 小集合键.includes(键[id]);
		if (在小集合 && r.small_memory_free) 方式 = "免计";
		记忆分组.set(id, { 方式, 附形: [] });
		if (在小集合) 小集合记忆成本 += 主根成本(方式, true);
		else 补集合记忆成本 += 主根成本(方式, false);
	}
	for (const r of 输入.roots) {
		const { id } = r;
		const 值 = r.fixed_key ?? 安排[id];
		if (值 === undefined) continue;
		if (值.startsWith("^")) {
			const 父 = 值.slice(1);
			const 组 = 记忆分组.get(父);
			检查(组, `附形 ${id} 必须引用已启用的独立主根：${父}`);
			检查(data.邻居[id].includes(父), `附形 ${id} 与主根 ${父} 缺少关联边`);
			键[id] = 键[父];
			检查(
				!(小集合键.includes(键[id]) && r.small_memory_free),
				`字根 ${id} 须独立记忆`,
			);
			// 非成字根也可能有声母读音，限小集合的成字根只提供韵母。
			if (组.方式 === "声母" && data.成字根.has(id)) {
				检查(
					r.initials?.includes(安排[父].slice(1)),
					`附形 ${id} 的声母与主根 ${父} 的音托 ${安排[父]} 不符`,
				);
			} else if (组.方式 === "韵母" && r.finals?.length) {
				检查(
					r.finals.includes(键[父]),
					`附形 ${id} 的韵母与主根 ${父} 的音托 ${安排[父]} 不符`,
				);
			}
			组.附形.push(id);
		}
		const k = 键[id];
		检查(
			键域[r.domain].includes(k) && (!r.optional || 小集合键.includes(k)),
			`字根 ${id} 超出键域`,
		);
		if (!锚点.has(id) && !小集合键.includes(k)) {
			检查(
				!r.weak || 值.startsWith("^"),
				`弱字根 ${id} 落补集合须使用声母锚点或作为一级附形`,
			);
			// 附形落在自身声母键时仍按拆分取码。
			if (r.initials?.some((s) => 声键[s] === k))
				检查(值.startsWith("^"), `字根 ${id} 须使用声母锚点`);
			else 直取根.add(id);
		}
	}
	const 同笔键 = new Set(输入.same_stroke_roots.map((id) => 键[id]));
	检查(
		[..."v;/"].every((k) => 同笔键.has(k)),
		"同笔三根须各占一个同笔键",
	);
	const 同键 = (组: string[]) =>
		检查(
			new Set(组.map((r) => 键[r]).filter(Boolean)).size <= 1,
			`同键约束冲突 ${组}`,
		);
	输入.same_key_groups.forEach(同键);
	for (const 组 of 输入.same_zone_groups) {
		同键(组.filter((r) => 小集合键.includes(键[r])));
		同键(组.filter((r) => !小集合键.includes(键[r])));
	}
	return {
		键,
		锚点,
		直取根,
		总字根数,
		声键,
		记忆分组,
		小集合记忆成本,
		补集合记忆成本,
	};
}
type 布局结果 = ReturnType<typeof 布局>;

function 编码(
	{ 输入, 件表, 字 }: FeihuaData,
	{ 键, 直取根, 声键 }: 布局结果,
	解: 解文件,
) {
	const 小根 = (r: string) => 小集合键.includes(键[r]);
	const 根键 = (r: string) => 键[r];
	const 基本: 映射 = Object.create(null),
		扩展: 映射 = Object.create(null);
	const 基本拆分 = 输入.components.map(({ id, splits }) => {
		const i = splits.findIndex((分) => 分.every(小根));
		检查(i >= 0, `部件 ${id} 没有可行基本拆分`);
		基本[id] = splits[i].map(根键).join("").slice(0, 3);
		return i;
	});
	const 需拆 = new Set(
		输入.chars
			.filter((c) => c.whole && !(c.root && 直取根.has(c.root)))
			.map((c) => c.whole),
	);
	for (const [id, i] of Object.entries(解.extended_splits)) {
		const 件 = 件表.get(id);
		检查(件 && Number.isInteger(i) && 需拆.has(id), `无效扩展拆分 ${id}`);
		const 各项 = 件.extended_splits ?? [];
		const 分 = 各项[i];
		检查(分, `无效扩展拆分 ${id}`);
		if ("last_first" in 分) {
			const 选号 = 基本拆分[件.序号];
			const 根 = 件.splits[选号];
			const 末 = 分.last_first[选号];
			检查(末 != null && 根[末] && 根[末] !== 根[0], `部件 ${id} 不能取末首`);
			扩展[id] = 根键(根[末]) + 根键(根[0]);
			continue;
		}
		检查(分.rest.every(小根), `部件 ${id} 的余根须落小集合`);
		检查(
			!分.preferred?.some((j) => "rest" in 各项[j] && 各项[j].rest.every(小根)),
			`部件 ${id} 同一正根取法有更优先的可行余拆`,
		);
		const 首 = "root" in 分 ? 键[分.root] : 声键[分.initial];
		检查(首 && 补集合键.includes(首), `部件 ${id} 的正根须落补集合`);
		扩展[id] = 首 + 分.rest.slice(0, 2).map(根键).join("");
	}
	for (const 组 of 输入.extended_constraints) {
		const 启用 = 组.filter((id) => 需拆.has(id)).map((id) => !!扩展[id]);
		检查(new Set(启用).size <= 1, `扩展拆分不一致 ${组}`);
	}
	const 形码 = 输入.chars.map(({ root, whole, sources, initials, char }) => {
		if (root && 直取根.has(root)) {
			const k = 键[root];
			检查(
				!initials.some((s) => 声键[s] === k),
				`补集合直取根与「${char}」声母同键`,
			);
			return k;
		}
		if (whole) {
			const 分 = 基本[whole];
			return 扩展[whole] ?? (分.length === 1 ? 分 + 分 : 分);
		}
		检查(sources, `缺少「${char}」的取码来源`);
		return sources
			.map((s) => ("root" in s ? 键[s.root] : 基本[s.component][s.index]))
			.join("");
	});
	const 全码 = 字.map(({ 声母, 字序号 }) => 声键[声母] + 形码[字序号]);
	const 第二键 = new Map(输入.chars.map((c, i) => [c.char, 形码[i][0]]));
	function 词码({ word, initials }: 求解词) {
		const [a, b, c, d] = initials.map((s) => 声键[s]);
		if (d) return a + b + c + d;
		const 字符 = [...word];
		return c
			? a + b + c + 第二键.get(字符[2])
			: a + 第二键.get(字符[0]) + b + 第二键.get(字符[1]);
	}
	return { 基本拆分, 全码, 词码 };
}

const 简码代价 = [0, 均衡一级简码码长, 2, 3];

interface 前缀节点 {
	子表: Map<string, 前缀节点>;
	条目: number[];
}

interface 方案 {
	值: number;
	减重: number;
	权: number;
	号: number;
	写入: () => void;
}

// 同等省键时，依次优先频序权重和大、字序号和小、先遍历的方案。
function 更优(甲: 方案, 乙: 方案 | undefined, λ?: number) {
	if (!乙) return true;
	const 省键 = 甲.值 - 乙.值;
	const 减重 = 甲.减重 - 乙.减重;
	// 扩展前沿时，0 和 Infinity 分别取最靠近两端的开区间解。
	const 差 =
		λ === undefined
			? 省键
			: λ === Infinity
				? 减重 || 省键
				: λ === 0
					? 省键 || 减重
					: 省键 + λ * 减重;
	return (
		差 > 0 ||
		(差 === 0 && (甲.权 > 乙.权 || (甲.权 === 乙.权 && 甲.号 < 乙.号)))
	);
}

// 三简仍可缩短输入，但选重时保留在全码组内。
export function 让全码(简长: number) {
	return 简长 === 1 || 简长 === 2;
}

export interface 简码选项 {
	指定?: { 索引: number; 长度: number };
	// 后处理可为同一全码组指定处理顺序和额外收益。
	排序?: (a: number, b: number) => number;
	λ?: number;
	选重收益?: (组: number[], 序: number, 长: number, 态: number) => number;
}

export function 计算首键最优简码(
	条目列表: Iterable<number>,
	data: FeihuaData,
	全码: string[],
	简长: Uint8Array,
	选项?: 简码选项,
) {
	const { 字频, 频序权重, 字 } = data;
	const 建节点 = (): 前缀节点 => ({ 子表: new Map(), 条目: [] });
	const 根 = 建节点();
	// 按原字序插入，子树自然按最小字序号排列。零频全码也占位。
	for (const i of 条目列表) {
		let 树 = 根;
		for (const 键 of 全码[i].slice(1)) {
			let 子 = 树.子表.get(键);
			if (!子) {
				子 = 建节点();
				树.子表.set(键, 子);
			}
			树 = 子;
		}
		树.条目.push(i);
	}

	// 每位表示一个已使用的祖先前缀，至多八种状态。
	function 求解({ 条目, 子表 }: 前缀节点, 层: number, 祖先: number): 方案[] {
		const 本位 = 条目.length ? 0 : 1 << (层 - 1);
		const 可用 = 祖先 | 本位;
		let 表: 方案[] = [{ 值: 0, 减重: 0, 权: 0, 号: 0, 写入: () => {} }];
		条目.sort(
			选项?.排序 ?? ((a, b) => 字频[b] - 字频[a] || 频序权重[b] - 频序权重[a]),
		);
		for (const [j, i] of 条目.entries()) {
			// 两键全码保留全码，不再分配一级简码。
			if (层 === 2) continue;
			if (!字频[i]) {
				检查(!字[i].必为二码, "零频数字无法分配二简");
				continue;
			}
			const 指定 = 字[i].必为二码
				? 2
				: 选项?.指定?.索引 === i
					? 选项.指定.长度
					: 0;
			const 新表: 方案[] = 指定 ? [] : 表.slice();
			for (let 长 = 1; 长 < 层; 长++) {
				const 位 = 1 << (长 - 1);
				if (!(祖先 & 位) || (指定 && 指定 !== 长)) continue;
				const 省键 = 字频[i] * (层 - 简码代价[长]);
				表.forEach((前, 态) => {
					if (态 & 位) return;
					const 减重 = 前.减重 + (选项?.选重收益?.(条目, j, 长, 态) ?? 0);
					if (减重 === -Infinity) return;
					const 候选 = {
						值: 前.值 + 省键,
						减重,
						权: 前.权 + 频序权重[i],
						号: 前.号 + 字[i].字序号,
						写入: () => {
							前.写入();
							简长[i] = 长;
						},
					};
					if (更优(候选, 新表[态 | 位], 选项?.λ)) 新表[态 | 位] = 候选;
				});
			}
			表 = 新表;
		}
		for (const 子 of 子表.values()) {
			const 子表项 = 求解(子, 层 + 1, 可用);
			const 合并: 方案[] = [];
			表.forEach((左, a) => {
				子表项.forEach((右, b) => {
					if (a & b) return;
					const 候选 = {
						值: 左.值 + 右.值,
						减重: 左.减重 + 右.减重,
						权: 左.权 + 右.权,
						号: 左.号 + 右.号,
						写入: () => {
							左.写入();
							右.写入();
						},
					};
					if (更优(候选, 合并[a | b], 选项?.λ)) 合并[a | b] = 候选;
				});
			});
			表 = 合并;
		}
		// 本节点的前缀只供子树内部使用，向上返回时消去该位。
		if (本位) {
			for (let i = 0; i < 本位; i++) {
				const 用 = 表[i | 本位];
				if (用 && 更优(用, 表[i], 选项?.λ)) 表[i] = 用;
			}
			表.length = 本位;
		}
		return 表;
	}
	const 最优 = 求解(根, 1, 0)[0];
	检查(最优, "无法满足数字二码约束，请检查二简冲突或全码占位");
	最优.写入();
	return { 省键: 最优.值, 减重: 最优.减重 };
}

export function 按首键分组(全码: string[]) {
	const 按首键 = new Map<string, number[]>();
	for (let i = 0; i < 全码.length; i++) {
		const 首 = 全码[i][0];
		const 列 = 按首键.get(首);
		if (列) 列.push(i);
		else 按首键.set(首, [i]);
	}
	return [...按首键.values()];
}

export function 计算最优简码(
	data: FeihuaData,
	全码: string[],
	选项?: 简码选项,
): Uint8Array {
	const 简长 = new Uint8Array(data.字.length);
	for (const 列 of 按首键分组(全码)) {
		计算首键最优简码(列, data, 全码, 简长, 选项);
	}
	return 简长;
}

// 线性当量按整串查询，陈当量按相邻键对查询。_ 表示空格。
function 行表(路径: string) {
	return readFileSync(join(import.meta.dirname, 路径), "utf8")
		.trimEnd()
		.split("\n");
}

function 读取表() {
	const 线性 = new Float64Array(1 << 20);
	for (const 行 of 行表("../common/linear-equivalence.txt")) {
		const i = 行.indexOf("\t");
		线性[码号(行.slice(0, i))] = Number(行.slice(i + 1));
	}
	const 陈 = Object.fromEntries(
		行表("../../hanzi-chai/data/equivalence.txt").map((行) => {
			const [键对, 值] = 行.split("\t");
			return [键对, Number(值)];
		}),
	);
	return { 线性, 陈 };
}
// 每键占五位，整串最多四键。一级简码未列入表中，当量为零。
function 码号(码: string) {
	let 值 = 0;
	for (const k of 码) 值 = 值 * 32 + 键表.indexOf(k) + 1;
	return 值;
}
let 表: ReturnType<typeof 读取表> | undefined;
function 统计器({ 线性, 陈 }: ReturnType<typeof 读取表>) {
	let 总当量 = 0,
		键数 = 0,
		总陈当量 = 0,
		组合数 = 0,
		实际键数 = 0;
	const 键频 = Object.fromEntries([...`${键表}_`].map((k) => [k, 0]));
	function 累加(码: string, 频: number, 权 = 频) {
		总当量 += 权 * 线性[码号(码)];
		键数 += 权 * 码.length;
		const 按键 = 码.length === 1 ? `${码}_` : 码;
		for (const k of 按键) 键频[k] += 频;
		let 当量 = 0;
		for (let i = 1; i < 按键.length; i++) 当量 += 陈[按键.slice(i - 1, i + 1)];
		总陈当量 += 频 * 当量;
		组合数 += 频 * (按键.length - 1);
		实际键数 += 频 * 按键.length;
	}
	return {
		累加,
		get 码长() {
			return 实际键数;
		},
		get 线性() {
			return 总当量 / 键数;
		},
		get 陈() {
			return 总陈当量 / 组合数;
		},
		占比: (k: string) => 键频[k] / 实际键数,
	};
}

export function 准备分析(解: unknown, data: FeihuaData) {
	校验结构(解);
	const 方案 = 布局(data, 解);
	const { 基本拆分, 全码, 词码 } = 编码(data, 方案, 解);

	const { 字频, 频序权重, 当量权重, 字, 输入 } = data;
	表 ??= 读取表();
	const 当量表 = 表;
	const 词 = 统计器(当量表);
	const 已见 = new Set<string>();
	let 选重词频 = 0;
	for (const w of data.词) {
		const 码 = 词码(w);
		词.累加(码, w.frequency);
		if (已见.has(码)) 选重词频 += w.frequency;
		已见.add(码);
	}
	const 词重码率 = 选重词频 / data.总词频;
	const 全码选重数 = 字.length - new Set(全码).size;
	const 扩展拆分部件数 = Object.keys(解.extended_splits).length;
	return {
		全码,
		复算(简长: Uint8Array) {
			const 单字 = 统计器(当量表);
			const 首选 = new Map<string, { 频: number; 权: number }>();
			let 单字重码率 = 0,
				单字指数重码率 = 0,
				均衡码长 = 0;
			const 码表行 = 字.map(({ 字序号, 声母 }, i) => {
				const 长 = 简长[i];
				const 码 = 长 ? 全码[i].slice(0, 长) : 全码[i];
				if (字[i].必为二码)
					检查(
						码.length === 2,
						`数字「${输入.chars[字序号].char}」必须为二码字`,
					);
				if (全码[i].length === 2)
					检查(
						长 === 0,
						`两键全码「${输入.chars[字序号].char}」不能分配一级简码`,
					);
				const 分组 = 让全码(长) ? 码 : 全码[i];
				const 频 = 字频[i],
					权 = 频序权重[i];
				const 前 = 首选.get(分组);
				if (前) {
					单字重码率 += Math.min(前.频, 频);
					单字指数重码率 += Math.min(前.权, 权);
					前.频 = Math.max(前.频, 频);
					前.权 = Math.max(前.权, 权);
				} else 首选.set(分组, { 频, 权 });
				单字.累加(码, 频, 当量权重[i]);
				均衡码长 += 频 * (长 === 1 ? 均衡一级简码码长 : 码.length);
				return {
					字: 输入.chars[字序号].char,
					声母,
					全码: 全码[i],
					简码: 长 ? 码 : undefined,
				};
			});
			const 混合 = (a: number, b: number) => 0.9 * a + 0.1 * b;
			const 单字按键分布: Record<string, number> = {},
				词按键分布: Record<string, number> = {},
				按键分布: Record<string, number> = {};
			let 按键分布偏离 = 0;
			for (const { 键, 目标, 低, 高 } of data.理想) {
				单字按键分布[键] = 单字.占比(键);
				词按键分布[键] = 词.占比(键);
				按键分布[键] = 混合(单字按键分布[键], 词按键分布[键]);
				const 差 = 按键分布[键] - 目标;
				按键分布偏离 += 差 > 0 ? 差 * 高 : -差 * 低;
			}
			const 混合键均当量 = 混合(单字.线性, 词.线性);
			const 原始目标 = {
				character_exponential_collision_rate: 单字指数重码率,
				word_collision_rate: 词重码率,
				balanced_average_code_length: 均衡码长,
				mixed_equivalence: 混合键均当量,
				key_distribution_loss: 按键分布偏离,
			};

			return {
				...方案,
				解,
				基本拆分,
				码表行,
				实际选重数: 字.length - 首选.size,
				全码选重数,
				单字重码率,
				单字指数重码率,
				词重码率,
				单字键均当量: 单字.线性,
				词键均当量: 词.线性,
				混合键均当量,
				单字陈当量: 单字.陈,
				词陈当量: 词.陈,
				混合陈当量: 混合(单字.陈, 词.陈),
				单字按键分布,
				词按键分布,
				按键分布,
				按键分布偏离,
				平均码长: 单字.码长,
				均衡码长,
				扩展拆分部件数,
				...聚合目标(原始目标),
			};
		},
	};
}
export function 分析(解: unknown, data: FeihuaData, 分配 = 计算最优简码) {
	const { 全码, 复算 } = 准备分析(解, data);
	return 复算(分配(data, 全码));
}
type FeihuaAnalysis = ReturnType<typeof 分析>;
export function 预算错误({
	小集合记忆成本,
	总字根数,
	补集合记忆成本,
}: FeihuaAnalysis) {
	if (
		小集合记忆成本 > SMALL_MEMORY_COST_LIMIT ||
		总字根数 > TOTAL_ROOT_LIMIT ||
		补集合记忆成本 > COMPLEMENT_MEMORY_COST_LIMIT
	)
		return `超出固定预算上限：小集合记忆成本 ${小集合记忆成本}/${SMALL_MEMORY_COST_LIMIT}、总字根数 ${总字根数}/${TOTAL_ROOT_LIMIT}、补集合记忆成本 ${补集合记忆成本}/${COMPLEMENT_MEMORY_COST_LIMIT}`;
}

export function score(solution: unknown, data: FeihuaData) {
	try {
		return 汇总评分(分析(solution, data));
	} catch (e) {
		return {
			valid: false as const,
			error: e instanceof Error ? e.message : String(e),
		};
	}
}

export function 汇总评分(analysis: FeihuaAnalysis) {
	const objectives = {
		character_exponential_collision_rate: analysis.单字指数重码率,
		word_collision_rate: analysis.词重码率,
		balanced_average_code_length: analysis.均衡码长,
		mixed_equivalence: analysis.混合键均当量,
		key_distribution_loss: analysis.按键分布偏离,
	};
	const metrics = {
		lse: analysis.综合损失,
		max_shortfall: analysis.最大落后度,
		mean_shortfall: analysis.平均落后度,
		actual_collisions: analysis.实际选重数,
		full_code_collisions: analysis.全码选重数,
		character_collision_rate: analysis.单字重码率,
		character_exponential_collision_rate: analysis.单字指数重码率,
		word_collision_rate: analysis.词重码率,
		balanced_average_code_length: analysis.均衡码长,
		character_equivalence: analysis.单字键均当量,
		word_equivalence: analysis.词键均当量,
		mixed_equivalence: analysis.混合键均当量,
		key_distribution: analysis.按键分布,
		key_distribution_loss: analysis.按键分布偏离,
		character_chen_equivalence: analysis.单字陈当量,
		word_chen_equivalence: analysis.词陈当量,
		mixed_chen_equivalence: analysis.混合陈当量,
		small_memory_cost: analysis.小集合记忆成本,
		total_roots: analysis.总字根数,
		complement_memory_cost: analysis.补集合记忆成本,
		average_code_length: analysis.平均码长,
		extended_split_count: analysis.扩展拆分部件数,
	};
	const error = 预算错误(analysis);
	if (error) return { valid: false as const, metrics, error };

	return {
		valid: true as const,
		objectives,
		metrics,
	};
}

const 输出目录 = join(import.meta.dirname, "output");
let 数据: FeihuaData | undefined;
export default function evaluate(solution: unknown) {
	数据 ??= loadData(输出目录);
	return score(solution, 数据);
}
