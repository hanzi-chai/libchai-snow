/** 飞花独立评分。直接使用冻结输入的 ID、解的实际键面和字符串编码。 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

// 正式评分入口。搜索时可复用 loadData 的结果，同一布局只分配一次简码。
export function score(solution: unknown, data: FeihuaData, details = false) {
	try {
		const 方案 = 准备编码(solution, data);
		const 简长 = 计算最优简码(data, 方案.全码);
		const 结果 = 汇总评分(方案, 计算指标(data, 方案, 简长));
		if (!details) return 结果;
		const codes = 方案.全码.map((full, i) => ({
			full,
			short: 简长[i] ? full.slice(0, 简长[i]) : null,
		}));
		return { ...结果, codes, word_codes: data.输入.words.map(方案.词码) };
	} catch (e) {
		return {
			valid: false as const,
			error: e instanceof Error ? e.message : String(e),
		};
	}
}

// 四项原始指标先各自标准化，再按温度 5 聚合。
const 目标区间 = {
	character_exponential_collision_rate: [0.01, 0.02],
	word_collision_rate: [0.03, 0.04],
	balanced_average_code_length: [2.15, 2.25],
	mixed_equivalence: [0.2, 0.25],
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

// 输入协议与字、词权重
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
	return {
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

// 布局约束与记忆成本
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
	const 主根 = new Map<string, 记忆方式>();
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
		主根.set(id, 方式);
		if (在小集合) 小集合记忆成本 += 主根成本(方式, true);
		else 补集合记忆成本 += 主根成本(方式, false);
	}
	for (const r of 输入.roots) {
		const { id } = r;
		const 值 = r.fixed_key ?? 安排[id];
		if (值 === undefined) continue;
		if (值.startsWith("^")) {
			const 父 = 值.slice(1);
			const 方式 = 主根.get(父);
			检查(方式, `附形 ${id} 必须引用已启用的独立主根：${父}`);
			检查(data.邻居[id].includes(父), `附形 ${id} 与主根 ${父} 缺少关联边`);
			键[id] = 键[父];
			检查(
				!(小集合键.includes(键[id]) && r.small_memory_free),
				`字根 ${id} 须独立记忆`,
			);
			// 非成字根也可能有声母读音，限小集合的成字根只提供韵母。
			if (方式 === "声母" && data.成字根.has(id)) {
				检查(
					r.initials?.includes(安排[父].slice(1)),
					`附形 ${id} 的声母与主根 ${父} 的音托 ${安排[父]} 不符`,
				);
			} else if (方式 === "韵母" && r.finals?.length) {
				检查(
					r.finals.includes(键[父]),
					`附形 ${id} 的韵母与主根 ${父} 的音托 ${安排[父]} 不符`,
				);
			}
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
		主根,
		小集合记忆成本,
		补集合记忆成本,
	};
}
type 布局结果 = ReturnType<typeof 布局>;

// 先确定每个部件的基本拆分，再生成字形码和词码。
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

export function 准备编码(解: unknown, data: FeihuaData) {
	校验结构(解);
	const 方案 = 布局(data, 解);
	return { ...方案, 解, ...编码(data, 方案, 解) };
}
type 编码结果 = ReturnType<typeof 准备编码>;

// 各首键独立求解。状态的每一位表示已占用的祖先简码。
const 简码代价 = [0, 均衡一级简码码长, 2, 3];

interface 前缀节点 {
	子表: Map<string, 前缀节点>;
	条目: number[];
}

interface 方案 {
	值: number;
	附加: number;
	权: number;
	号: number;
	写入: () => void;
}

// 同等省键时，依次优先频序权重和大、字序号和小、先遍历的方案。
function 更优(甲: 方案, 乙: 方案 | undefined, 规则?: 简码规则) {
	if (!乙) return true;
	const 省键 = 甲.值 - 乙.值;
	const 差 = 规则?.比较?.(省键, 甲.附加 - 乙.附加) ?? 省键;
	return (
		差 > 0 ||
		(差 === 0 && (甲.权 > 乙.权 || (甲.权 === 乙.权 && 甲.号 < 乙.号)))
	);
}

// 三简仍可缩短输入，但选重时保留在全码组内。
export function 让全码(简长: number) {
	return 简长 === 1 || 简长 === 2;
}

// 网页可替换候选顺序、约束及收益。正式评分始终使用默认规则。
export interface 简码规则 {
	排序?: (a: number, b: number) => number;
	限长?: (i: number) => number;
	比较?: (省键: number, 附加: number) => number;
	收益?: (组: number[], 序: number, 长: number, 态: number) => number;
}

export function 计算首键最优简码(
	条目列表: Iterable<number>,
	data: FeihuaData,
	全码: string[],
	简长: Uint8Array,
	规则?: 简码规则,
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

	// 祖先记录哪些前缀可用，表的下标记录其中哪些已被当前子树占用。
	function 求解({ 条目, 子表 }: 前缀节点, 层: number, 祖先: number): 方案[] {
		const 本位 = 条目.length ? 0 : 1 << (层 - 1);
		const 可用 = 祖先 | 本位;
		let 表: 方案[] = [{ 值: 0, 附加: 0, 权: 0, 号: 0, 写入: () => {} }];
		条目.sort(
			规则?.排序 ?? ((a, b) => 字频[b] - 字频[a] || 频序权重[b] - 频序权重[a]),
		);
		for (const [j, i] of 条目.entries()) {
			// 两键全码保留全码，不再分配一级简码。
			if (层 === 2) continue;
			if (!字频[i]) {
				检查(!字[i].必为二码, "零频数字无法分配二简");
				continue;
			}
			const 指定 = 字[i].必为二码 ? 2 : (规则?.限长?.(i) ?? 0);
			const 新表: 方案[] = 指定 ? [] : 表.slice();
			for (let 长 = 1; 长 < 层; 长++) {
				const 位 = 1 << (长 - 1);
				if (!(祖先 & 位) || (指定 && 指定 !== 长)) continue;
				const 省键 = 字频[i] * (层 - 简码代价[长]);
				表.forEach((前, 态) => {
					if (态 & 位) return;
					const 附加 = 前.附加 + (规则?.收益?.(条目, j, 长, 态) ?? 0);
					if (附加 === -Infinity) return;
					const 候选 = {
						值: 前.值 + 省键,
						附加,
						权: 前.权 + 频序权重[i],
						号: 前.号 + 字[i].字序号,
						写入: () => {
							前.写入();
							简长[i] = 长;
						},
					};
					if (更优(候选, 新表[态 | 位], 规则)) 新表[态 | 位] = 候选;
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
						附加: 左.附加 + 右.附加,
						权: 左.权 + 右.权,
						号: 左.号 + 右.号,
						写入: () => {
							左.写入();
							右.写入();
						},
					};
					if (更优(候选, 合并[a | b], 规则)) 合并[a | b] = 候选;
				});
			});
			表 = 合并;
		}
		// 本节点的前缀只供子树内部使用，向上返回时消去该位。
		if (本位) {
			for (let i = 0; i < 本位; i++) {
				const 用 = 表[i | 本位];
				if (用 && 更优(用, 表[i], 规则)) 表[i] = 用;
			}
			表.length = 本位;
		}
		return 表;
	}
	const 最优 = 求解(根, 1, 0)[0];
	检查(最优, "无法满足数字二码约束，请检查二简冲突或全码占位");
	最优.写入();
	return { 省键: 最优.值, 附加: 最优.附加 };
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
	规则?: 简码规则,
): Uint8Array {
	const 简长 = new Uint8Array(data.字.length);
	for (const 列 of 按首键分组(全码)) {
		计算首键最优简码(列, data, 全码, 简长, 规则);
	}
	return 简长;
}

// 线性当量按整串查询，一级简码的当量为零。
function 读取表() {
	const 线性 = new Float64Array(1 << 20);
	const 路径 = join(import.meta.dirname, "../common/linear-equivalence.txt");
	for (const 行 of readFileSync(路径, "utf8").trimEnd().split("\n")) {
		const i = 行.indexOf("\t");
		线性[码号(行.slice(0, i))] = Number(行.slice(i + 1));
	}
	return 线性;
}
// 每键占五位，整串最多四键。一级简码未列入表中，当量为零。
function 码号(码: string) {
	let 值 = 0;
	for (const k of 码) 值 = 值 * 32 + 键表.indexOf(k) + 1;
	return 值;
}
let 表: ReturnType<typeof 读取表> | undefined;
function 当量统计器() {
	表 ??= 读取表();
	const 线性 = 表;
	let 总当量 = 0,
		键数 = 0;
	return {
		累加(码: string, 权: number) {
			总当量 += 权 * 线性[码号(码)];
			键数 += 权 * 码.length;
		},
		get 线性() {
			return 总当量 / 键数;
		},
	};
}

export function 统计词(data: FeihuaData, { 词码 }: 编码结果) {
	const 词 = 当量统计器();
	// 已按频率降序，同码第一条免选重。
	const 已见 = new Set<string>();
	let 选重词频 = 0;
	for (const w of data.词) {
		const 码 = 词码(w);
		词.累加(码, w.frequency);
		if (已见.has(码)) 选重词频 += w.frequency;
		已见.add(码);
	}
	const 词重码率 = 选重词频 / data.总词频;
	return { 词键均当量: 词.线性, 词重码率 };
}

export function 计算指标(
	data: FeihuaData,
	方案: 编码结果,
	简长: Uint8Array,
	{ 词键均当量, 词重码率 } = 统计词(data, 方案),
) {
	const { 字频, 频序权重, 当量权重, 字, 输入 } = data;
	const { 全码 } = 方案;
	const 单字 = 当量统计器();
	const 首选 = new Map<string, { 频: number; 权: number }>();
	let 单字重码率 = 0,
		单字指数重码率 = 0,
		平均码长 = 0,
		均衡码长 = 0;
	for (const [i, { 字序号 }] of 字.entries()) {
		const 长 = 简长[i];
		const 码 = 长 ? 全码[i].slice(0, 长) : 全码[i];
		if (字[i].必为二码)
			检查(码.length === 2, `数字「${输入.chars[字序号].char}」必须为二码字`);
		if (全码[i].length === 2)
			检查(长 === 0, `两键全码「${输入.chars[字序号].char}」不能分配一级简码`);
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
		单字.累加(码, 当量权重[i]);
		平均码长 += 频 * (码.length === 1 ? 2 : 码.length);
		均衡码长 += 频 * (长 === 1 ? 均衡一级简码码长 : 码.length);
	}
	const objectives = {
		character_exponential_collision_rate: 单字指数重码率,
		word_collision_rate: 词重码率,
		balanced_average_code_length: 均衡码长,
		mixed_equivalence: 0.9 * 单字.线性 + 0.1 * 词键均当量,
	};

	const 聚合 = 聚合目标(objectives);
	const metrics = {
		...objectives,
		lse: 聚合.综合损失,
		max_shortfall: 聚合.最大落后度,
		mean_shortfall: 聚合.平均落后度,
		actual_collisions: 字.length - 首选.size,
		full_code_collisions: 字.length - new Set(全码).size,
		character_collision_rate: 单字重码率,
		character_equivalence: 单字.线性,
		word_equivalence: 词键均当量,
		small_memory_cost: 方案.小集合记忆成本,
		total_roots: 方案.总字根数,
		complement_memory_cost: 方案.补集合记忆成本,
		average_code_length: 平均码长,
		extended_split_count: Object.keys(方案.解.extended_splits).length,
	};
	return {
		objectives,
		metrics,
		各项目标落后度: 聚合.各项目标落后度,
	};
}
export function 预算错误({
	小集合记忆成本,
	总字根数,
	补集合记忆成本,
}: 布局结果) {
	if (
		小集合记忆成本 > SMALL_MEMORY_COST_LIMIT ||
		总字根数 > TOTAL_ROOT_LIMIT ||
		补集合记忆成本 > COMPLEMENT_MEMORY_COST_LIMIT
	)
		return `超出固定预算上限：小集合记忆成本 ${小集合记忆成本}/${SMALL_MEMORY_COST_LIMIT}、总字根数 ${总字根数}/${TOTAL_ROOT_LIMIT}、补集合记忆成本 ${补集合记忆成本}/${COMPLEMENT_MEMORY_COST_LIMIT}`;
}

export function 汇总评分(
	方案: 编码结果,
	{ objectives, metrics }: ReturnType<typeof 计算指标>,
) {
	const error = 预算错误(方案);
	if (error) return { valid: false as const, metrics, error };
	return { valid: true as const, objectives, metrics };
}

const 输出目录 = join(import.meta.dirname, "output");
let 数据: FeihuaData | undefined;
export default function evaluate(solution: unknown) {
	数据 ??= loadData(输出目录);
	return score(solution, 数据);
}

if (import.meta.main) {
	const { values, positionals } = parseArgs({
		options: { input: { type: "string" }, details: { type: "boolean" } },
		allowPositionals: true,
	});
	const data = loadData(values.input ?? 输出目录);
	for (const file of positionals.length ? positionals : ["-"]) {
		try {
			const result = score(
				JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8")),
				data,
				values.details,
			);
			console.log(JSON.stringify(result));
			if (!result.valid) process.exitCode = 1;
		} catch (e) {
			console.log(JSON.stringify({ valid: false, error: String(e) }));
			process.exitCode = 1;
		}
	}
}
