import { spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
	合并分类器,
	合并拼写运算,
	type 字形,
	type 字形拼写运算,
	字符,
	应用拼写运算,
	是部件,
	校验配置结构,
	type 模式,
	生成笔画路径,
	type 笔画名称,
	type 部件,
	默认分类器,
} from "hanzi-chai";
import { dump } from "js-yaml";
import {
	定位笔画 as 定位,
	比较笔画顺序,
	确保存在,
	type 笔画节点 as 节点,
	路径标签,
	转义XML,
} from "../common/glyphs.ts";
import {
	余根来源,
	type 余部拆分,
	创建字库,
	创建融合,
	判定余部拆分,
	基本拆分配色,
	查重排,
	生成网页报告,
	笔形签名,
	输出目录,
	重建飞花输入,
	重排特征,
	首部件,
} from "./preprocess.ts";
import {
	analyzeSolution,
	applyDecisionToMapping,
	loadData,
	score,
	取条目权重,
	type 导出解,
	是声母锚点,
	计算单键最优分组,
	键号,
	默认声键,
} from "./score.ts";

const 用法 = [
	"bun feihua/postprocess.ts [--solution <解>] [--input <输入>] [--inkscape inkscape]",
	"bun feihua/postprocess.ts --normalize [--solution <解> | --run <演化目录>] [--input <输入>]",
	"默认读写 feihua/output/ 下的 input.json、solution.json 和各项产物。声母整理写入 normalized.json。",
].join("\n");
const { values: 参数 } = parseArgs({
	options: {
		input: { type: "string" },
		solution: { type: "string" },
		run: { type: "string" },
		inkscape: { type: "string" },
		normalize: { type: "boolean" },
		help: { type: "boolean", short: "h" },
	},
});
if (参数.help) {
	console.log(用法);
	process.exit(0);
}
const { run, solution, normalize } = 参数;
if ((run && (!normalize || solution)) || (normalize && 参数.inkscape))
	throw Error(用法);
const 快照路径 = run
	? resolve(run, "champion", "solution.json")
	: resolve(solution ?? join(输出目录, "solution.json"));
const 数据 = loadData(参数.input ?? 输出目录);

const 单字母 = Object.keys(默认声键).filter((声) => 声.length === 1);

function 整理(路径: string, 输出: string) {
	if (resolve(路径) === resolve(输出)) throw Error("请单独保存置换后的解");
	const 解: ReturnType<typeof 导出解> = JSON.parse(readFileSync(路径, "utf8"));
	const 原评分 = score(解, 数据);
	if (!原评分.valid)
		throw Error(`${路径} 不是有效的自由布局解：${原评分.error}`);

	const 布局 = 解.initial_keys;
	const 原布局 = { ...布局 };
	// 同组中至多一个单字母可以匹配。按固定声母顺序打破平局，
	// 使输入解即使事先经过任意整体置换，也能得到同一个代表。
	const 置换 = new Map<string, string>();
	for (const 声 of 单字母) {
		const 键 = 原布局[声];
		if (!置换.has(键)) 置换.set(键, 声);
	}
	const 上限 = 置换.size;
	const 已用 = new Set(置换.values());
	const 空键 = 单字母.filter((键) => !已用.has(键));
	for (const 声 of [...Object.keys(默认声键), "0"]) {
		const 键 = 原布局[声];
		if (!置换.has(键)) 置换.set(键, 空键[置换.size - 上限]);
	}
	if (置换.size !== 单字母.length) throw Error("未得到完整的大集合置换");
	const 换键 = (键: string) => 置换.get(键) ?? 键;
	for (const [声, 键] of Object.entries(原布局)) 布局[声] = 换键(键);
	for (const [根, 值] of Object.entries(解.assignments)) {
		if (!值.startsWith("@")) 解.assignments[根] = 换键(值);
	}
	解.key_name_roots = Object.fromEntries(
		Object.entries(解.key_name_roots).map(([键, 根]) => [换键(键), 根]),
	);
	const 匹配数 = (表: Record<string, string>) =>
		单字母.filter((声) => 表[声] === 声).length;
	if (匹配数(布局) !== 上限) throw Error("未达到同名匹配上限");
	const 复算 = score(解, 数据);
	if (!isDeepStrictEqual(原评分, 复算))
		throw Error(`${路径} 置换前后评分不一致：${JSON.stringify(复算)}`);
	写JSON(输出, 解);
	return {
		来源: resolve(路径),
		文件: 输出,
		原布局,
		布局,
		置换: Object.fromEntries(置换),
		匹配前: 匹配数(原布局),
		匹配后: 匹配数(布局),
		上限,
		同键组: Object.fromEntries(
			单字母.map((键) => [
				键,
				Object.keys(布局).filter((声) => 布局[声] === 键),
			]),
		),
		...复算,
	};
}

function 写JSON(路径: string, 内容: unknown) {
	writeFileSync(路径, JSON.stringify(内容, null, 2));
}
if (normalize) {
	mkdirSync(输出目录, { recursive: true });
	const 代表 = 整理(快照路径, join(输出目录, "normalized.json"));
	写JSON(join(输出目录, "layout.json"), 代表);
	console.log("单字母同名匹配", 代表.匹配前, "→", 代表.匹配后, "复算一致");
	if (run) {
		const 来源 = join(run, "solutions");
		const { frontier }: { frontier: { id: string }[] } = JSON.parse(
			readFileSync(join(来源, "pool.json"), "utf8"),
		);
		const 前沿 = frontier.map(({ id }) => {
			if (!/^sol_\d+$/.test(id)) throw Error(`未知解编号：${id}`);
			const 文件 = `${id}.json`;
			return {
				id,
				...整理(join(来源, 文件), join(输出目录, `frontier-${文件}`)),
			};
		});
		写JSON(join(输出目录, "frontier.json"), 前沿);
		console.log("已整理并核验", 前沿.length, "个前沿解");
	}
	process.exit(0);
}

// 由独立评分模块 score.ts 核验索引、最少根与一致性约束。
const 评分解析 = analyzeSolution(快照路径, 数据);
if (!评分解析.ok) throw Error(`快照校验失败：${评分解析.error}`);
const { analysis, data: 评分数据 } = 评分解析;
// 从当前方案配置重建展示元数据（字形笔画、分部、词典等），并核对与 input.json 一致。
const 输入 = 重建飞花输入(评分数据.冻结);
const 导出指标 = {
	简码重码权重: analysis.决策.简码重码权重,
	实际选重数: analysis.实际选重数,
	全码选重数: analysis.全码选重数,
	单字重码率: analysis.单字重码率,
	单字指数重码率: analysis.单字指数重码率,
	词重码率: analysis.词重码率,
	混合重码率: analysis.混合重码率,
	均衡平均码长: analysis.均衡平均码长,
	平均码长: analysis.平均码长,
	小集合组数: analysis.小集合组数,
	小集合根数: analysis.小集合根数,
	补集合例外组数: analysis.补集合例外组数,
};
const 配置 = 输入.配置;
const 导出表 = 确保存在(配置.form, "缺少 form");
const 导出映射 = 导出表.mapping as Record<string, unknown>;
applyDecisionToMapping(评分数据, analysis, 导出映射);
for (const [附名, 主名] of Object.entries(输入.折叠映射)) {
	if (Object.hasOwn(导出映射, 主名)) 导出映射[附名] = 导出映射[主名];
	else delete 导出映射[附名];
}
const 键名字根组表 = analysis.键名组.map((组) =>
	组.map((r) => 评分数据.根[r].名称),
);
const 键名主根 = new Set(键名字根组表.map(([主根]) => 主根));
const 键名字根 = new Set(键名字根组表.flat());
const 直取字形 = new Map<number, string>();
for (const 字 of 评分数据.字) {
	if (analysis.直取根.has(字.字形根))
		直取字形.set(输入.字[字.字序号].字形, 评分数据.根[字.字形根].名称);
}
const 导出拆分 = 输入.部件.map((件, i) => {
	const { 拆分, 扩展拆分 } = analysis.决策;
	const 扩号 = 扩展拆分[i];
	const 展示扩 = 扩号 >= 0 ? 件.扩展拆法?.[扩号] : undefined;
	const 原扩 =
		扩号 >= 0 ? 评分数据.输入.components[i].extended_splits?.[扩号] : undefined;
	if (展示扩 && 原扩 && "initial" in 原扩) {
		导出映射[展示扩.首根] = { element: `声-${原扩.initial}` };
	}
	const 字根 = 件.拆分[拆分[i]].map((h) => 件.候选[h].字根[0]);
	const 整字根 = 直取字形.get(件.id);
	return {
		字形: `字形-${件.id.toString(16).padStart(5, "0")}`,
		字根,
		重复: !整字根 && !展示扩 && 字根.length === 1 ? 2 : 1,
		...(整字根 ? { 整字根 } : {}),
		...(展示扩
			? {
					扩展拆分: [
						{
							名称:
								展示扩.首根.length === 5 ? `字形-${展示扩.首根}` : 展示扩.首根,
							笔画: 展示扩.首笔,
						},
						...展示扩.余.map((h) => ({
							名称: 件.候选[h].字根[0],
							笔画: 件.候选[h].笔画,
						})),
					],
				}
			: {}),
	};
});
const 导出码表 = `${analysis.码表行.map(([字序号, 码]) => `${输入.字[字序号].字}\t${码}`).join("\n")}\n`;
const 简码表 = new Map<string, Map<string, string>>();
const 简码文本 = analysis.简码行
	.map(([字序号, 全码, 简码]) => {
		const { 字 } = 输入.字[字序号];
		const 字码 = 简码表.get(字) ?? new Map<string, string>();
		字码.set(全码, 简码);
		简码表.set(字, 字码);
		return `${字}\t${简码}\n`;
	})
	.join("");
校验配置结构(配置);
const { 拆分 } = analysis.决策;
const 字库 = 创建字库(配置);
// 准包围是取码视角：显示仍保留原操作数的上下／三分排版。
// 只移除保留操作数的这两类变换，其余方案字形修订正常应用。
function 变量(项: 模式): number | undefined {
	return typeof 项 !== "number" && "variable" in 项 ? 项.variable : undefined;
}
const 掰字形ID = 0xd772f;
function 是准包围({ from, to }: 字形拼写运算): boolean {
	if (typeof to === "number" || !("references" in to)) return false;
	if (typeof from === "number")
		return (
			from === 掰字形ID &&
			to.operator === "⿴" &&
			to.references[0] === 0x403a3 &&
			to.references[1] === 0x0c112
		);
	if (!("references" in from)) return false;
	const 前 = from.references.map(变量);
	if (前.some((项) => 项 === undefined)) return false;
	if (from.operator === "⿱" && to.operator === "⿵")
		return isDeepStrictEqual(前, to.references.map(变量));
	if (
		!["⿲", "⿳"].includes(String(from.operator)) ||
		to.operator !== "⿴" ||
		to.references.length !== 2
	)
		return false;
	const [外, 内] = to.references;
	return (
		typeof 外 !== "number" &&
		"references" in 外 &&
		外.operator === (from.operator === "⿲" ? "⿰" : "⿱") &&
		isDeepStrictEqual(外.references.map(变量), [前[0], 前[2]]) &&
		变量(内) === 前[1]
	);
}
const 准包围运算 = 配置.data?.glyph_algebra?.filter(是准包围) ?? [];
function 匹配范围包含(外: 模式, 内: 模式): boolean {
	if (typeof 外 === "number") return 外 === 内;
	if (!("variable" in 外)) return false;
	if (!外.id_set) return true;
	if (typeof 内 === "number") return 外.id_set.includes(内);
	return (
		"variable" in 内 &&
		内.id_set !== undefined &&
		内.id_set.every((id) => 外.id_set?.includes(id))
	);
}
// 下游运算可能匹配已经准包围化的子形，例如谷的 ⿱⿵八𠆢口 → ⿳八𠆢口。
// 显示移除准包围后，也恢复其匹配模式；仍执行原来的三分转换。
function 显示匹配模式(项: 模式): 模式 {
	if (typeof 项 === "number" || !("references" in 项)) return 项;
	const references = 项.references.map(显示匹配模式);
	const 恢复上下 =
		项.operator === "⿵" &&
		准包围运算.some(({ from, to }) => {
			if (
				typeof from === "number" ||
				!("references" in from) ||
				typeof to === "number" ||
				!("references" in to) ||
				from.operator !== "⿱" ||
				to.operator !== "⿵" ||
				from.references.length !== references.length
			)
				return false;
			return from.references.every((子项, i) =>
				匹配范围包含(子项, references[i]),
			);
		});
	return { ...项, operator: 恢复上下 ? "⿱" : 项.operator, references };
}
const 显示字库 = 创建字库({
	...配置,
	data: {
		...配置.data,
		glyph_algebra: 配置.data?.glyph_algebra
			?.filter((运算) => !是准包围(运算))
			.map((运算) => ({ ...运算, from: 显示匹配模式(运算.from) })),
	},
});
const { 融合 } = 创建融合(配置);
// 字形运算生成的临时分部只存在于实际树中，不一定有可按 ID 读取的字库记录。
const 原形索引 = new Map<number, 字形>();
function 收集原形(形: 字形) {
	if (原形索引.has(形.id)) return;
	原形索引.set(形.id, 形);
	if (!是部件(形)) for (const 子 of 形.部分列表) 收集原形(子);
}
for (const 字 of 输入.字)
	收集原形(确保存在(字库.获取字形(字.字形), `缺少 minimal 字形 ${字.字}`));
const 取形 = (id: number) =>
	融合(
		确保存在(
			原形索引.get(id) ?? 字库.获取字形(id),
			`缺少字形 ${id.toString(16)}`,
		),
	);
const 键序 = ["AOEIUV;/", "BPMFDTNL", "GKHWJQXY", "ZCSR,."];
const 全键 = 键序.join("").toLowerCase();
const 是字形根 = (名: string) =>
	/^(?:字形-[0-9a-f]{5}|成字-[0-9a-f]{5}-.)$/u.test(名);
const 是根名 = (名称: string) => 是字形根(名称) || /^[1-5]$/.test(名称);
const 归并缓存 = new Map<string, { 名称: string; 键: string }>();
function 取归并终点(
	名: string,
	链 = new Set<string>(),
): { 名称: string; 键: string } {
	const 旧 = 归并缓存.get(名);
	if (旧 !== undefined) return 旧;
	if (链.has(名)) throw Error(`归并成环：${名}`);
	const 值 = 确保存在(配置.form?.mapping[名], `未启用字根 ${名}`);
	let 终点: { 名称: string; 键: string };
	if (typeof 值 === "string" && 值.length === 1 && 全键.includes(值)) {
		终点 = { 名称: 名, 键: 值 };
	} else if (!Array.isArray(值) && typeof 值 === "object") {
		const 目标 = 取归并终点(值.element, new Set([...链, 名]));
		// 声母锚点等非字根元素只提供键位。
		终点 = 是根名(值.element) ? 目标 : { 名称: 名, 键: 目标.键 };
	} else throw Error(`不支持的字根安排：${名}`);
	归并缓存.set(名, 终点);
	return 终点;
}
function 取键(名: string): string {
	return 取归并终点(名).键;
}
const 部件表 = new Map(输入.部件.map((件, i) => [件.id, i]));
const 分部表 = new Map(输入.复合体.map((项) => [项.id, 项]));
const 分类器 = 合并分类器(配置.analysis?.classifier);
const 声规则 = 确保存在(合并拼写运算(配置.algebra).get("声"), "缺少声母规则");
const 权威码 = new Map<string, Set<string>>();
for (const [字序号, 码] of analysis.码表行) {
	const 字 = 输入.字[字序号].字;
	const 集 = 权威码.get(字) ?? new Set<string>();
	集.add(码);
	权威码.set(字, 集);
}

function 显示笔序(分析: 节点, 显示: 节点): number[] {
	const 对应 = Array<number>(分析.笔画.length).fill(-1);
	const 已用 = new Set<number>();
	function 配对(前: 节点, 后: 节点) {
		if (是部件(前.形) && 是部件(后.形)) {
			if (前.形.id !== 后.形.id || 前.笔画.length !== 后.笔画.length)
				throw Error(
					`显示部件不对应：${前.形.id.toString(16)} → ${后.形.id.toString(16)}`,
				);
			for (let i = 0; i < 前.笔画.length; i++) {
				const a = 前.笔画[i];
				const b = 后.笔画[i];
				if (a < 0 && b < 0) continue;
				if (a < 0 || b < 0 || 对应[a] !== -1 || 已用.has(b))
					throw Error("显示笔画重复或缺失");
				对应[a] = b;
				已用.add(b);
			}
			return;
		}
		if (前.子项.length === 后.子项.length && 前.子项.length > 0) {
			for (let i = 0; i < 前.子项.length; i++) 配对(前.子项[i], 后.子项[i]);
			return;
		}
		// ⿲／⿳(甲、乙、丙) → ⿴(⿰／⿱(甲、丙)、乙)。按操作数位置还原，不能按同形根出现次序猜测。
		if (
			!是部件(前.形) &&
			!是部件(后.形) &&
			前.形.结构描述字符 === "⿴" &&
			["⿲", "⿳"].includes(后.形.结构描述字符) &&
			前.子项.length === 2 &&
			后.子项.length === 3 &&
			前.子项[0].子项.length === 2
		) {
			配对(前.子项[0].子项[0], 后.子项[0]);
			配对(前.子项[1], 后.子项[1]);
			配对(前.子项[0].子项[1], 后.子项[2]);
			return;
		}
		throw Error(`无法对应分析与显示结构：${前.形.id.toString(16)}`);
	}
	配对(分析, 显示);
	if (对应.some((笔) => 笔 < 0) || 已用.size !== 显示.笔画.length)
		throw Error("显示笔画未完整对应");
	return 对应;
}
type 配色角色 =
	| "initial"
	| "component1"
	| "component2"
	| "component3"
	| "positive"
	| "remainder1"
	| "remainder2";
type 字根出现 = { 名称: string; 笔画: number[] };
function 部件取根(节点: 节点): 字根出现[] {
	const 序号 = 确保存在(部件表.get(节点.形.id), "找不到预处理部件");
	const 件 = 输入.部件[序号];
	return 件.拆分[拆分[序号]].map((i, k) => {
		const 候选 = 件.候选[i];
		const 名称 = 候选.字根[0];
		const 求解名 = 评分数据.根[评分数据.部件[序号].拆分[拆分[序号]][k]].名称;
		if (
			(输入.折叠映射[名称] ?? 名称) !== 求解名 ||
			!"aoeiuv;/".includes(取键(名称))
		)
			throw Error("所选候选不是小集合字根");
		return {
			名称,
			笔画: 候选.笔画.map((笔) => 节点.笔画[笔 - 1]).filter((笔) => 笔 >= 0),
		};
	});
}
const 签名缓存 = new Map<number, string>();
function 全形签名(件: 部件) {
	let 值 = 签名缓存.get(件.id);
	if (值 === undefined) {
		值 = 笔形签名(
			件,
			件.笔画列表.map((_, i) => i),
		);
		签名缓存.set(件.id, 值);
	}
	return 值;
}
function 固定正根(正部: 节点, 名称: string): 字根出现 {
	const 原形 = 名称.startsWith("字形-")
		? 取形(Number.parseInt(名称.slice(3), 16))
		: undefined;
	let 当前 = 正部;
	while (true) {
		const 匹配 =
			原形 === undefined
				? 是部件(当前.形) &&
					当前.形.笔画数() === 1 &&
					String(分类器[当前.形.笔画列表[0].feature]) === 名称
				: 当前.形.id === 原形.id ||
					(是部件(当前.形) &&
						是部件(原形) &&
						全形签名(当前.形) === 全形签名(原形));
		if (匹配) return { 名称, 笔画: 当前.笔画.filter((笔) => 笔 >= 0) };
		当前 = 确保存在(当前.子项[0], `无法定位完整正根 ${名称}`);
	}
}
const 根图 = new Map<string, string[]>();
const 笔画名 = ["横", "竖", "撇", "点", "折"];
function 取显示根图(名称: string) {
	let paths = 根图.get(名称);
	if (paths === undefined) {
		const 形 = 确保存在(
			显示字库.获取字形(Number.parseInt(名称.slice(3, 8), 16)),
			`缺少显示字根：${名称}`,
		);
		paths = 生成笔画路径(形.图形盒子.获取笔画列表());
		根图.set(名称, paths);
	}
	return paths;
}
function 根元素(根: 字根出现, colorIndex: number, colorRole: 配色角色) {
	const paths = 是字形根(根.名称) ? 取显示根图(根.名称) : undefined;
	return {
		label: {
			initial: "声母",
			component1: "字根1",
			component2: "字根2",
			component3: "字根3",
			positive: "正根",
			remainder1: "余根1",
			remainder2: "余根2",
		}[colorRole],
		name: 是字形根(根.名称) ? 根.名称 : 笔画名[Number(根.名称) - 1],
		key: 取键(根.名称),
		colorIndex,
		colorRole,
		...(paths ? { paths } : {}),
	};
}
type 演示 = {
	paths: string[];
	roots: { strokes: number[]; name: string; colorRole: 配色角色 }[];
	shortestCode: string;
	shortestCollision?: boolean;
	rows: {
		pinyin: string;
		shortCode?: string;
		elements: {
			label: string;
			name: string;
			key: string;
			colorIndex: number;
			colorRole: 配色角色;
			paths?: string[];
		}[];
	}[];
};
function 分析字形(id: number) {
	const 形 = 取形(id);
	const 笔画 = 形.图形盒子.获取笔画列表();
	const 树 = 定位(
		形,
		笔画.map((_, i) => i),
	);
	const 原分析形 = 确保存在(原形索引.get(id), "缺少分析字形");
	const 显示形 = 字库.获取字形(id)
		? (显示字库.获取字形(id) ?? 原分析形)
		: 原分析形;
	const 显示笔画 = 显示形.图形盒子.获取笔画列表();
	const 对应 = 显示笔序(
		定位(
			原分析形,
			笔画.map((_, i) => i),
		),
		定位(
			显示形,
			显示笔画.map((_, i) => i),
		),
	);
	let 根: 字根出现[];
	let 次数 = 1;
	let 正部位 = -1;
	let 正根位置: 报告字形["正根位置"];
	let 余部拆分: 报告字形["余部拆分"];
	const 基本根 = 是部件(形) ? 部件取根(树) : [];
	if (是部件(形)) {
		const 覆盖 = 基本根.flatMap((项) => 项.笔画).sort((甲, 乙) => 甲 - 乙);
		if (JSON.stringify(覆盖) !== JSON.stringify(笔画.map((_, i) => i)))
			throw Error(
				`部件笔画未完整覆盖，请核对输入与当前字库：${id.toString(16)}`,
			);
	}
	const 直取 = 直取字形.get(id);
	if (直取) {
		根 = [{ 名称: 直取, 笔画: 树.笔画 }];
		余部拆分 = "整字直取";
	} else if (是部件(形)) {
		const { 扩展拆分, 重复 } = 导出拆分[确保存在(部件表.get(id), "缺少部件")];
		根 = 扩展拆分
			? 扩展拆分.slice(0, 3).map(({ 名称, 笔画 }) => ({
					名称,
					笔画: 笔画.map((p) => 树.笔画[p - 1]),
				}))
			: 基本根.slice(0, 3);
		次数 = 重复;
		余部拆分 = 判定余部拆分([树], 根);
	} else {
		const 分部 = 确保存在(分部表.get(形.id), "缺少冻结分部");
		正部位 = 树.子项.findIndex(
			(子, i) =>
				子.形.id === 分部.正部 &&
				JSON.stringify(
					树.子项.filter((_, j) => i !== j).map((项) => 项.形.id),
				) === JSON.stringify(分部.余部),
		);
		if (正部位 < 0) throw Error("冻结正部不匹配");
		const 正部 = 树.子项[正部位];
		if ("字根" in 分部.正根) 根 = [固定正根(正部, 分部.正根.字根)];
		else {
			const 件 = 首部件(正部);
			if (件.形.id !== 分部.正根.部件) throw Error("不完整正根来源不匹配");
			根 = 部件取根(件).slice(0, 1);
		}
		正根位置 = "其他";
		if (正部.笔画.every((笔) => 笔 < 0 || 根[0].笔画.includes(笔))) {
			if (正部位 === 0) 正根位置 = "取前";
			else if (正部位 === 树.子项.length - 1) 正根位置 = "取后";
		}
		const 余部 = 树.子项.filter((_, i) => i !== 正部位);
		const 余节点 = 余根来源(余部);
		if (余节点.length !== 分部.余根.length) throw Error("余根来源数量不匹配");
		for (const [i, 请求] of 分部.余根.entries()) {
			if (余节点[i].形.id !== 请求.部件) throw Error("余根来源部件不匹配");
			根.push(...部件取根(余节点[i]).slice(0, 请求.数量));
		}
		const 余形 = 余部.length === 1 ? 余部[0].形 : 形;
		余部拆分 = 判定余部拆分(
			余部,
			根.slice(1),
			是部件(余形) ? undefined : 余形.结构描述字符,
		);
	}
	const 根角色: 配色角色[] = 是部件(形)
		? ["component1", "component2", "component3"]
		: ["positive", "remainder1", "remainder2"];
	const 基础形码 = 根.map((项, i) => 根元素(项, i + 2, 根角色[i]));
	if (直取) 基础形码[0].label = 键名主根.has(直取) ? "键名字根" : "无理字根";
	const 形码 = 基础形码.flatMap((项) => Array.from({ length: 次数 }, () => 项));
	return {
		形,
		正部位,
		正根位置,
		余部拆分,
		根,
		基本根,
		基础形码,
		形码,
		paths: 生成笔画路径(显示笔画),
		显示笔画,
		roots: 根.map((项, i) => ({
			strokes: 项.笔画.map((笔) => 对应[笔]),
			name: 项.名称,
			colorRole: 根角色[i],
		})),
		完整拆分: 基本根.map((项) => {
			根元素(项, 2, "component1");
			return {
				名称: 项.名称,
				键: 取键(项.名称),
				笔画: 项.笔画.map((笔) => 对应[笔]),
			};
		}),
	};
}

const characters: Record<string, 演示> = {};
const 字频表 = new Map<string, number>();
const 字声频表 = new Map<string, Map<string, number>>();
const 字声权重表 = new Map<string, Map<string, number>>();
const { 频序权重 } = 取条目权重(
	评分数据,
	评分数据.零声母 === null ? 0 : 键号(取键("声-0")),
);
let 字音序号 = 0;
for (const 条 of 评分数据.输入.chars) {
	字频表.set(条.char, 条.frequency);
	const 声频 = 字声频表.get(条.char) ?? new Map<string, number>();
	const 声权 = 字声权重表.get(条.char) ?? new Map<string, number>();
	for (const [i, 声] of 条.initials.entries()) {
		const 键 = 声 === "0" ? 取键("声-0") : 声;
		const 频 = 条.initial_counts?.[i] ?? 1;
		声频.set(键, (声频.get(键) ?? 0) + 频);
		声权.set(键, (声权.get(键) ?? 0) + 频序权重[字音序号++]);
	}
	字声频表.set(条.char, 声频);
	字声权重表.set(条.char, 声权);
}
const minimal = new Map<number, string[]>();
for (const 字 of 输入.字) {
	const 字列 = minimal.get(字.字形) ?? [];
	if (!字列.includes(字.字)) 字列.push(字.字);
	minimal.set(字.字形, 字列);
}
const 目标字形 = new Set([
	...输入.部件.map((件) => 件.id),
	...输入.复合体.map((形) => 形.id),
]);
const 别名 = new Map<number, Set<string>>();
for (const [, 记录] of 字库) {
	for (const { id } of 记录.final_glyphs) {
		if (!目标字形.has(id)) continue;
		const 字列 = 别名.get(id) ?? new Set<string>();
		字列.add(记录.character.获取名称());
		别名.set(id, 字列);
	}
}
function 取选重码(全码: string, 简码?: string) {
	return 简码 && 简码.length <= 2 ? 简码 : 全码;
}
const 重码表 = new Map<string, string[]>();
for (const [字, 码集] of 权威码) {
	for (const 全码 of 码集) {
		const 码 = 取选重码(全码, 简码表.get(字)?.get(全码));
		const 同组 = 重码表.get(码) ?? [];
		同组.push(字);
		重码表.set(码, 同组);
	}
}
for (const [码, 同组] of 重码表) if (同组.length < 2) 重码表.delete(码);
const 重码首选 = new Map<string, string>();
for (const [码, 同组] of 重码表) {
	const 首键 = 码[0];
	const 排序 = [...同组].sort(
		(甲, 乙) =>
			(字声权重表.get(乙)?.get(首键) ?? 0) -
				(字声权重表.get(甲)?.get(首键) ?? 0) ||
			(字频表.get(乙) ?? 0) - (字频表.get(甲) ?? 0) ||
			(甲 < 乙 ? -1 : Number(甲 > 乙)),
	);
	重码首选.set(码, 排序[0]);
}
const 全码计数 = new Map<string, number>();
for (const 码集 of 权威码.values()) {
	for (const 全码 of 码集) 全码计数.set(全码, (全码计数.get(全码) ?? 0) + 1);
}
if (
	[...全码计数.values()].reduce((和, 数量) => 和 + 数量 - 1, 0) !==
	导出指标.全码选重数
)
	throw Error("报告的全码选重统计与独立评分不一致");
if (
	[...重码表.values()].reduce((和, 同组) => 和 + 同组.length - 1, 0) !==
	导出指标.实际选重数
)
	throw Error("报告的重码统计与独立评分不一致");
const 报告字形表: 报告字形[] = [];
const 重码元素 = new Map<
	string,
	{ 成员: Map<string, string>; 位置: Set<string>[] }
>();
const 部件排序键: { id: string; 笔画名称: 笔画名称[] }[] = [];
const 精简候选: { id: string; 正部: number; 余部: string }[] = [];
const 形名 = (id: number) => id.toString(16).padStart(5, "0");
for (const id of [...目标字形].sort(
	(甲, 乙) => Number(minimal.has(乙)) - Number(minimal.has(甲)) || 甲 - 乙,
)) {
	const 结果 = 分析字形(id);
	const 主字 = minimal.get(id) ?? [];
	const 全别名 = [...new Set([...主字, ...(别名.get(id) ?? [])])];
	const 报告行: 报告字形["行"] = [];
	for (const 字 of 全别名) {
		const 读音 = 输入.读音频数.get(字);
		if (!读音) {
			if (主字.includes(字)) throw Error(`minimal 字缺少读音：${字}`);
			continue;
		}
		const rows = [...读音.keys()].map((pinyin) => {
			const 声 = 应用拼写运算(声规则, pinyin);
			const elements = [
				{
					label: "声母",
					name: 声 === "0" ? "零声母" : 声,
					key: 取键(`声-${声}`),
					colorIndex: 0,
					colorRole: "initial" as const,
				},
				...结果.形码,
			];
			const 编码 = elements.map((项) => 项.key).join("");
			const shortCode = 主字.includes(字)
				? 简码表.get(字)?.get(编码)
				: undefined;
			return {
				pinyin,
				...(shortCode ? { shortCode } : {}),
				elements,
			};
		});
		for (const 行 of rows) {
			const 编码 = 行.elements.map((项) => 项.key).join("");
			const 简码 = 行.shortCode;
			const 选重码 = 取选重码(编码, 简码);
			const 同组 = 主字.includes(字) ? (重码表.get(选重码) ?? []) : [];
			if (同组.length) {
				const 组 = 重码元素.get(选重码) ?? {
					成员: new Map<string, string>(),
					位置: 行.elements.map(() => new Set<string>()),
				};
				组.成员.set(字, 形名(id));
				for (const [位置, 项] of 行.elements.entries()) {
					const 名 =
						位置 === 0
							? `声-${项.name === "零声母" ? "0" : 项.name}`
							: 是字形根(项.name)
								? 项.name
								: String(笔画名.indexOf(项.name) + 1);
					组.位置[位置].add(取归并终点(名).名称);
				}
				重码元素.set(选重码, 组);
			}
			报告行.push({
				字,
				拼音: 行.pinyin,
				编码,
				简码,
				元素: 行.elements.map(({ label, name, key, colorRole }) => ({
					label,
					name,
					key,
					colorRole,
				})),
				重码同组: 同组,
			});
		}
		if (主字.includes(字)) {
			if (字 in characters) throw Error(`同一字有多个不同字形：${字}`);
			const 实际 = new Set(
				rows.map((行) => 行.elements.map((项) => 项.key).join("")),
			);
			const 预期 = 确保存在(权威码.get(字), "码表缺字");
			if (实际.size !== 预期.size || [...实际].some((码) => !预期.has(码)))
				throw Error(`展示与独立评分码表不一致：${字}`);
			const 声频 = 字声频表.get(字);
			let shortestCode = "";
			let 最短是简码 = false;
			let 最佳频数 = -1;
			for (const 行 of rows) {
				const 是简码 = 行.shortCode !== undefined;
				const 实际码 = 行.shortCode ?? 行.elements.map((项) => 项.key).join("");
				const 频数 = 声频?.get(行.elements[0].key) ?? 0;
				if (
					!shortestCode ||
					实际码.length < shortestCode.length ||
					(实际码.length === shortestCode.length && 频数 > 最佳频数)
				) {
					shortestCode = 实际码;
					最短是简码 = 是简码;
					最佳频数 = 频数;
				}
			}
			const 首选 = 最短是简码 ? undefined : 重码首选.get(shortestCode);
			const shortestCollision = 首选 !== undefined && 首选 !== 字;
			characters[字] = {
				paths: 结果.paths,
				roots: 结果.roots,
				shortestCode,
				...(shortestCollision ? { shortestCollision: true } : {}),
				rows,
			};
		}
	}
	if (!报告行.length)
		报告行.push({
			字: "",
			拼音: "",
			编码: 结果.基础形码.map((项) => 项.key).join(""),
			元素: 结果.基础形码,
			重码同组: [],
		});
	const 报告ID = 形名(id);
	const { 形 } = 结果;
	const 是部件字形 = 是部件(形);
	if (是部件字形)
		部件排序键.push({
			id: 报告ID,
			笔画名称: 结果.显示笔画.map((笔) => 笔.feature),
		});
	else if (主字.length) {
		const { 正部, 余部 } = 确保存在(分部表.get(id), "缺少冻结分部");
		// 三分结构余下的两个操作数保留原排列，横排与竖排分别覆盖。
		精简候选.push({
			id: 报告ID,
			正部,
			余部: JSON.stringify(余部.length > 1 ? [形.结构描述字符, ...余部] : 余部),
		});
	}
	报告字形表.push({
		id: 报告ID,
		名称: 原形索引.get(id)?.name ?? "",
		别名: 全别名,
		minimal: 主字,
		类别: 是部件字形 ? "部件" : "复合体",
		正根位置: 结果.正根位置,
		余部拆分: 结果.余部拆分,
		笔顺: 是部件字形
			? 结果.显示笔画.map((笔) => 分类器[笔.feature]).join("")
			: undefined,
		paths: 结果.paths,
		roots: 结果.roots,
		作为部件的形码: 是部件字形
			? 结果.完整拆分
					.slice(0, 3)
					.map((根) => 根.键)
					.join("")
			: 结果.基础形码.map((项) => 项.key).join(""),
		完整拆分: 结果.完整拆分,
		分部: 是部件字形
			? []
			: 形.部分列表.map((子, i) => ({
					id: 形名(子.id),
					正部: i === 结果.正部位,
				})),
		行: 报告行,
	});
}
if (Object.keys(characters).length !== 权威码.size)
	throw Error("小鱼数据未完整覆盖 minimal");
for (const 项 of 报告字形表)
	for (const 子 of 项.分部)
		if (!目标字形.has(Number.parseInt(子.id, 16)))
			throw Error(`递归分部未收录：${子.id}`);
// 只补报告图标。ID 依次对应横、竖、撇、点、乙。
const 单笔图 = [0x00000, 0x00002, 0x00004, 0x00006, 0x00015].map((id, i) => {
	const 形 = 确保存在(显示字库.获取字形(id), `缺少代表笔画 ${形名(id)}`);
	const 笔画 = 形.图形盒子.获取笔画列表();
	if (笔画.length !== 1) throw Error(`代表笔画不是单笔：${形名(id)}`);
	return [String(i + 1), 生成笔画路径(笔画)] as const;
});
const 部件顺序 = 部件排序键.sort(比较笔画顺序).map(({ id }) => id);
const 报告数据: 报告 = {
	版本: 1 as const,
	来源: 快照路径,
	指标: 导出指标,
	统计: {
		minimal字数: 权威码.size,
		字声母数: [...权威码.values()].reduce((和, 集) => 和 + 集.size, 0),
		字形数: 报告字形表.length,
		部件数: 输入.部件.length,
		重码组数: 重码表.size,
	},
	字根图: Object.fromEntries([...根图, ...单笔图]),
	部件顺序,
	精简集: 生成精简集(部件顺序, 精简候选),
	字形: 报告字形表,
	重码组: [...重码表]
		.sort(
			([甲码, 甲组], [乙码, 乙组]) =>
				乙组.length - 甲组.length || (甲码 < 乙码 ? -1 : Number(甲码 > 乙码)),
		)
		.map(([编码, 同组]) => {
			const { 成员, 位置 } = 确保存在(
				重码元素.get(编码),
				`报告缺少重码组：${编码}`,
			);
			return {
				编码,
				差异位置: 位置.flatMap((元素, i) => (元素.size > 1 ? [i + 1] : [])),
				成员: 同组.map((字) => ({
					id: 确保存在(成员.get(字), `重码组缺字：${字} ${编码}`),
					字,
				})),
			};
		}),
};
const 小鱼数据 = {
	version: 2,
	name: "冰雪飞花 beta",
	source: 快照路径,
	metrics: 导出指标,
	characters,
};
const 图目录 = mkdtempSync(join(tmpdir(), "feihua-postprocess-"));
process.on("exit", () => rmSync(图目录, { recursive: true, force: true }));
const 字根产物 = 生成字根图();
const 拆分页图 = resolve(图目录, "component-splits");
writeFileSync(`${拆分页图}.svg`, 生成基本拆分分页图(报告数据, 部件排序键));
const 产物: Record<string, string | Buffer> = {
	"config.yaml": dump(配置),
	"code.txt": 导出码表,
	"splits.json": JSON.stringify(导出拆分, null, 2),
	"分析.json": JSON.stringify(导出指标, null, 2),
	"short-code.txt": 简码文本,
	"feihua-beta.json": JSON.stringify(小鱼数据),
	"report.json": JSON.stringify(报告数据),
	"report.html": 生成网页报告("report", 报告数据),
	"root-chart.svg": 字根产物.svg,
	"root-chart.png": 字根产物.png,
	"root-chart.pdf": 字根产物.pdf,
	"component-splits.pdf": 转换SVG(拆分页图, "pdf"),
};
// 所有数据、码表、报告和字根图验证成功后，才替换当前产物。
mkdirSync(输出目录, { recursive: true });
const 写入锁 = resolve(输出目录, ".postprocess-lock");
mkdirSync(写入锁);
try {
	for (const [名, 数据] of Object.entries(产物))
		writeFileSync(join(写入锁, 名), 数据);
	for (const 名 of Object.keys(产物))
		renameSync(join(写入锁, 名), join(输出目录, 名));
} finally {
	rmSync(写入锁, { recursive: true, force: true });
}
console.log(
	`后处理完成：${权威码.size} 个 minimal 字、${报告字形表.length} 个字形，全部 minimal 编码与独立评分一致。\n${输出目录}/feihua-beta.json\n${输出目录}/report.html\n${输出目录}/root-chart.png\n${输出目录}/component-splits.pdf`,
);

function 转换SVG(前缀: string, 格式: "png" | "pdf"): Buffer {
	const 转换 = spawnSync(
		参数.inkscape ?? "inkscape",
		[
			`${前缀}.svg`,
			"--export-area-page",
			`--export-type=${格式}`,
			格式 === "pdf" ? "--export-text-to-path" : "--export-width=2520",
			`--export-filename=${前缀}.${格式}`,
		],
		{ encoding: "utf8" },
	);
	if (转换.error || 转换.status !== 0)
		throw Error(
			`SVG 已写入 ${前缀}.svg；${格式.toUpperCase()} 转换失败（退出码 ${转换.status}，信号 ${转换.signal}）。\n${转换.error?.message ?? 转换.stderr}`,
		);
	return readFileSync(`${前缀}.${格式}`);
}

function 生成字根图() {
	const 前缀 = resolve(图目录, "root-chart");
	const 映射 = 导出表.mapping;

	const 笔画 = ["⼀", "⼁", "⼃", "⼂", "乙"];
	const 配色 = {
		B: { 字: "#7950a4", 底: "#faf7fd", 边: "#d7c7e7" },
		A: { 字: "#3065a0", 底: "#f7faff", 边: "#c5d6ea" },
		绿: { 字: "#29816a", 底: "#f3fbf7", 边: "#bfdfd1" },
		灰: { 字: "#626b76", 底: "#f4f5f6", 边: "#d0d4d9" },
		无理: "#c83e49",
	};

	// 士、囗、雨、竹即使没有直接取码，也在图中显示。
	const 白名单 = new Set([
		"字形-0020f",
		"字形-00259",
		"字形-0070c",
		"字形-04414",
	]);
	const 展示字根 = new Set(白名单);
	const 取根次数 = new Map<string, number>();
	for (const 字 of Object.values(characters)) {
		for (const { name } of 字.roots) {
			展示字根.add(name);
			取根次数.set(name, (取根次数.get(name) ?? 0) + 1);
		}
	}

	const 同笔符号 = new Map(
		输入.同笔主根.map((名, i) => [名, ["２", "３", "４"][i]]),
	);
	for (const 名 of 展示字根) {
		const { 名称, 键 } = 取归并终点(名);
		if (
			同笔符号.has(名称) ||
			(!键名主根.has(名) &&
				!键序[0].toLowerCase().includes(键) &&
				取根次数.get(名) === 1)
		)
			展示字根.delete(名);
	}
	const 小集合根 = [...展示字根]
		.filter(
			(名) =>
				名.startsWith("字形-") && 键序[0].toLowerCase().includes(取键(名)),
		)
		.map((id) => {
			const 件 = 取形(Number.parseInt(id.slice(3), 16));
			if (!是部件(件)) throw Error(`小集合字根应为部件：${id}`);
			const 笔画名称 = 件.笔画列表.map((笔) => 笔.feature);
			return { id, 笔画名称, 特征: 重排特征(件), 签名: 全形签名(件) };
		})
		.sort(比较笔画顺序);
	const 同类根 = new Map<string, typeof 小集合根>();
	for (const 根 of 小集合根) {
		const 已见 = 同类根.get(根.特征.分组) ?? [];
		const 在前 = 已见.find(
			(前) =>
				前.笔画名称.some((笔, i) => 笔 !== 根.笔画名称[i]) &&
				查重排(根.特征, 前.特征, 前.签名),
		);
		if (在前 && !白名单.has(根.id)) {
			展示字根.delete(根.id);
			console.log(`字根图隐藏 ${根.id}，重排同形的 ${在前.id} 笔顺在前`);
		} else {
			已见.push(根);
			同类根.set(根.特征.分组, 已见);
		}
	}

	const 键笔画 = new Map<string, string[]>();
	for (const [位, 符号] of 笔画.entries()) {
		if (!展示字根.has(String(位 + 1))) continue;
		const 键 = 取键(String(位 + 1));
		const 符号组 = 键笔画.get(键) ?? [];
		符号组.push(符号);
		键笔画.set(键, 符号组);
	}

	type 根组 = { 终点: string; 键: string; 字根: string[]; 无理: boolean };
	const 分组 = new Map<string, 根组>();
	const 同笔组表 = new Map<string, { 键: string; 成员: string[] }>();
	for (const [主名] of 同笔符号) {
		const 块 = new Set<string>([主名]);
		for (let n = 0; n !== 块.size; ) {
			n = 块.size;
			for (const 组 of 评分数据.强归并组) {
				const 名称组 = 组.map((r) => 评分数据.根[r].名称);
				if (名称组.some((名) => 块.has(名))) {
					for (const 名 of 名称组) 块.add(名);
				}
			}
		}
		const 启用成员 = [...块].filter((名) => 映射[名] != null);
		if (启用成员.length) {
			同笔组表.set(主名, { 键: 取键(主名), 成员: 启用成员 });
		}
	}
	const 小集合键根 = new Map<string, number[]>();
	const 补集合锚点根 = new Map<string, number[]>();
	const 补集合直落根 = new Map<string, number[]>();
	for (let r = 0; r < 评分数据.输入.roots.length; r++) {
		const 键 = analysis.键[r];
		if (!键) continue;
		if (键序[0].toLowerCase().includes(键)) {
			const 列表 = 小集合键根.get(键);
			if (列表) 列表.push(r);
			else 小集合键根.set(键, [r]);
		} else {
			const 表 = 是声母锚点(
				评分数据.根[r].空间[analysis.决策.安排[r]],
				评分数据.零声母,
			)
				? 补集合锚点根
				: 补集合直落根;
			const 列表 = 表.get(键);
			if (列表) 列表.push(r);
			else 表.set(键, [r]);
		}
	}
	const 展开折叠 = (r: number) => {
		const 主名 = 评分数据.根[r].名称;
		return 输入.折叠成员[主名] ?? [主名];
	};
	let 补集合组两倍 = 0;
	for (const 键 of 全键) {
		if (键序[0].toLowerCase().includes(键)) continue;
		const 锚根列 = 补集合锚点根.get(键) ?? [];
		const 直落列 = 补集合直落根.get(键) ?? [];
		for (const r of 锚根列) {
			const 名称列 = 展开折叠(r);
			分组.set(`anchor:${键}:${r}`, {
				终点: 名称列[0],
				键,
				字根: 名称列,
				无理: false,
			});
		}
		const 锚视觉 = new Set(锚根列);
		const { 组数两倍, 连通族 } = 计算单键最优分组(评分数据, 直落列, 锚视觉);
		补集合组两倍 += 组数两倍;
		for (const [i, 族] of 连通族.entries()) {
			const 名称列 = 族.flatMap(展开折叠);
			if (!名称列.length) continue;
			分组.set(`complement:${键}:${i}`, {
				终点: 名称列[0],
				键,
				字根: 名称列,
				无理: true,
			});
		}
	}
	let 小集合组两倍 = 0;
	const 同笔成员集 = new Set([...同笔组表.values()].flatMap((项) => 项.成员));
	for (const 键 of 键序[0].toLowerCase()) {
		const 根列 = 小集合键根.get(键) ?? [];
		const { 组数两倍, 连通族 } = 计算单键最优分组(评分数据, 根列);
		小集合组两倍 += 组数两倍;
		for (const [i, 族] of 连通族.entries()) {
			const 名称列 = 族.flatMap(展开折叠).filter((名) => !同笔成员集.has(名));
			if (!名称列.length) continue;
			分组.set(`small:${键}:${i}`, {
				终点: 名称列[0],
				键,
				字根: 名称列,
				无理: false,
			});
		}
	}
	if (!分组.size && !同笔组表.size) throw Error("配置中没有启用的字形字根");
	// 预算按所有启用组计数，先核对，再筛选图中实际使用的成员。
	if (
		小集合组两倍 / 2 !== 导出指标.小集合组数 ||
		补集合组两倍 / 2 !== 导出指标.补集合例外组数
	)
		throw Error("启用字根的组数与优化指标不一致");
	const 同笔图例 = new Map<string, string[]>();
	for (const [终点名, { 键, 成员 }] of 同笔组表) {
		const 符号 = 确保存在(同笔符号.get(终点名), 终点名);
		同笔图例.set(符号, [终点名, ...成员.filter((名) => 名 !== 终点名)]);
		键笔画.set(键, [...(键笔画.get(键) ?? []), 符号]);
		分组.set(终点名, { 终点: 终点名, 键, 字根: [符号], 无理: false });
	}
	for (const [键名, 组] of [...分组.entries()]) {
		if (同笔符号.has(键名)) continue;
		组.字根 = 组.字根.filter((名) => 展示字根.has(名));
		if (!组.字根.length) {
			分组.delete(键名);
			continue;
		}
		// 主根优先，其余附形按配置声明顺序紧随。
		组.字根.sort((甲, 乙) => Number(乙 === 组.终点) - Number(甲 === 组.终点));
	}

	const 宽 = 1680,
		页高 = 1188,
		边距 = 40,
		间距 = 10;
	const 格宽 = (宽 - 边距 * 2 - 间距 * 7) / 8;
	const 字号 = 26,
		格距 = 32,
		正文左距 = 12 + (格距 - 字号) / 2,
		正文顶距 = 49 + (格距 - 字号) / 2,
		内容宽 = 格宽 - 24;
	const 每行根数 = Math.floor(内容宽 / 格距);
	type 排版组 = 根组 & { 起格: number };
	function 排版(键: string) {
		const 组列表: 排版组[] = [];
		let 起格 = 0,
			上组无理 = false;
		const 本键组 = [...分组.values()]
			.filter((组) => 组.键 === 键)
			// 五笔画根和键名字根已显示在键格右上角，参与统计但不重复占用字根网格。
			.map((组) => ({
				...组,
				字根: 组.字根.filter((名) => 是字形根(名) && !键名字根.has(名)),
			}))
			.filter((组) => 组.字根.length > 0)
			.sort((甲, 乙) => Number(甲.无理) - Number(乙.无理));
		for (const 组 of 本键组) {
			const 剩余 = 每行根数 - (起格 % 每行根数);
			// 字根统一落在网格上；短归并组不跨行，无理区从新行开始。
			if (剩余 < 每行根数 && (组.字根.length > 剩余 || (组.无理 && !上组无理)))
				起格 += 剩余;
			组列表.push({ ...组, 起格 });
			起格 += 组.字根.length;
			上组无理 = 组.无理;
		}
		return { 组列表, 高: Math.ceil(起格 / 每行根数) * 格距 };
	}
	const 键布局 = new Map([...全键].map((键) => [键, 排版(键)]));
	function 取布局(键: string) {
		const 布局 = 键布局.get(键);
		if (!布局) throw Error(`缺少键布局：${键}`);
		return 布局;
	}
	const 行高 = 键序.map((行) =>
		Math.max(156, ...[...行.toLowerCase()].map((键) => 取布局(键).高 + 66)),
	);
	const 图高 = 160 + 行高.reduce((和, 高) => 和 + 高, 0) + 间距 * 3 + 40;
	// 过密的方案整体等比缩小；始终保持 A4 横版，字根组不拆到其他键格。
	const 缩放 = Math.min(1, (页高 - 32) / 图高);
	const 平移横 = (宽 - 宽 * 缩放) / 2;
	const 平移纵 = (页高 - 图高 * 缩放) / 2;
	const 片段: string[] = [];
	function 文本(
		横: number,
		纵: number,
		内容: string,
		大小: number,
		色 = "#23384a",
		附加 = "",
	) {
		片段.push(
			`<text x="${横}" y="${纵}" font-size="${大小}" fill="${色}" ${附加}>${转义XML(内容)}</text>`,
		);
	}
	function 矩形(
		横: number,
		纵: number,
		格宽: number,
		高: number,
		填色: string,
		边色: string,
		圆角 = 10,
	) {
		片段.push(
			`<rect x="${横}" y="${纵}" width="${格宽}" height="${高}" rx="${圆角}" fill="${填色}" stroke="${边色}"/>`,
		);
	}
	function 字形文字(
		横: number,
		顶: number,
		内容: string,
		大小: number,
		色: string,
		字距 = 大小,
	) {
		片段.push(
			`<g aria-label="${转义XML(内容)}" fill="none" stroke="${色}" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round">`,
		);
		for (const [序, 字] of [...内容].entries()) {
			const 单笔位 = 笔画.indexOf(字);
			let 路径: string[];
			if (单笔位 >= 0) {
				路径 = 单笔图[单笔位][1];
			} else {
				const 码位 = 确保存在(字.codePointAt(0), "图中文字缺少码位");
				const 如字符 = 字符.从码位创建(码位);
				if (!如字符.ok) throw 如字符.error;
				const 形 = 确保存在(
					显示字库.查询字符的字形(如字符.value)?.[0],
					`字库缺少图中文字：${字}`,
				);
				路径 = 生成笔画路径(形.图形盒子.获取笔画列表());
			}
			片段.push(
				`<svg x="${横 + 序 * 字距}" y="${顶}" width="${大小}" height="${大小}" viewBox="0 0 100 100">${路径标签(路径)}</svg>`,
			);
		}
		片段.push("</g>");
	}
	片段.push('<g data-heading="冰雪飞花">');
	字形文字(边距, 30, "冰雪飞花", 48, "#17364a");
	片段.push("</g>");
	矩形(边距 + 222, 45, 66, 29, "#e5f4f0", "#b8dbd1", 14);
	文本(
		边距 + 255,
		65,
		"beta",
		17,
		"#287762",
		'text-anchor="middle" font-weight="600"',
	);
	文本(
		边距,
		114,
		"小集合 · 紫色　 /　 大集合 · 蓝色　 /　 大集合右上 · 绿色键名字根　 /　 顶栏中央 · 声母　 /　 无理字根 · 红色",
		17,
		"#617380",
	);
	const 键名表 = new Map(
		键名字根组表.map((组) => [
			取键(组[0]),
			组.filter((名) => 展示字根.has(名)),
		]),
	);
	const 键中标 = new Map<string, string[]>();
	for (const 声 of [...Object.keys(评分数据.声键), "0"]) {
		const 标记 = 声 === "0" ? "零声母" : 声;
		const 键 = 取键(`声-${声}`);
		键中标.set(键, [...(键中标.get(键) ?? []), 标记]);
	}
	let 纵 = 146;
	for (const [行号, 行] of 键序.entries()) {
		const 高 = 行高[行号];
		for (const [列号, 大写键] of [...行].entries()) {
			const 横 = 边距 + 列号 * (格宽 + 间距),
				键 = 大写键.toLowerCase();
			const 色 = 行号 === 0 ? 配色.B : ",.".includes(键) ? 配色.绿 : 配色.A;
			片段.push(`<g data-key="${转义XML(大写键)}">`);
			矩形(横, 纵, 格宽, 高, 色.底, 色.边);
			文本(
				横 + 15,
				纵 + 33,
				大写键,
				27,
				色.字,
				'font-family="Arial, sans-serif" font-weight="700"',
			);
			const 键名列 = 键名表.get(键);
			const 中标 = 键中标.get(键);
			let 右左 = 横 + 格宽 - 15;
			let 中号 = 中标 ? (中标.length === 1 ? 19 : 16) : 0;
			const 中标宽 = (大小: number) => {
				if (!中标) return { 宽度: [] as number[], 总宽: 0 };
				const 间隔 = 5;
				const 宽度 = 中标.map((标) =>
					标 === "零声母" ? 3 * 大小 : 大小 * (标.length === 1 ? 0.6 : 1.1),
				);
				return {
					宽度,
					总宽: 宽度.reduce((和, 宽) => 和 + 宽, 0) + 间隔 * (中标.length - 1),
				};
			};
			if (键名列?.length) {
				const 数量 = 键名列.length;
				const 根距 = 数量 === 1 ? 0 : 中标 ? 3 : 4;
				const 最大宽 = 中标 ? 格宽 - 92 : 格宽 - 64;
				let 根号 =
					数量 === 1
						? 字号
						: Math.min(
								中标 ? 22 : 字号,
								Math.max(18, Math.floor((最大宽 - 根距 * (数量 - 1)) / 数量)),
							);
				let 右宽 = 数量 * 根号 + 根距 * (数量 - 1);
				if (中标) {
					const 默认中宽 = 中标宽(中号).总宽;
					while (
						根号 > 18 &&
						横 + (格宽 + 默认中宽) / 2 + 6 > 横 + 格宽 - 15 - 右宽
					) {
						根号--;
						右宽 = 数量 * 根号 + 根距 * (数量 - 1);
					}
					if (横 + (格宽 + 默认中宽) / 2 + 6 > 横 + 格宽 - 15 - 右宽) {
						中号 = Math.min(中号, 16);
					}
				}
				右左 = 横 + 格宽 - 15 - 右宽;
				片段.push('<g data-key-name-group="true">');
				for (const [序, 名称] of 键名列.entries()) {
					片段.push(
						`<svg data-root="${转义XML(名称)}" data-key-name="true" x="${右左 + 序 * (根号 + 根距)}" y="${纵 + 33 - 9.75 - 根号 / 2}" width="${根号}" height="${根号}" viewBox="0 0 100 100"><title>${转义XML(名称)}</title><g fill="none" stroke="${配色.绿.字}" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round">${路径标签(取显示根图(名称))}</g></svg>`,
					);
				}
				片段.push("</g>");
			}
			if (中标) {
				const 间隔 = 5;
				const 左界 = 横 + 42;
				while (中号 > 8 && 中标宽(中号).总宽 + 6 > 右左 - 左界) 中号--;
				const { 宽度, 总宽 } = 中标宽(中号);
				let 左 = 横 + (格宽 - 总宽) / 2;
				if (左 + 总宽 + 6 > 右左) {
					左 = 左界 + Math.max(0, (右左 - 左界 - 总宽) / 2);
				}
				for (const [i, 标] of 中标.entries()) {
					if (标 === "零声母")
						字形文字(左, 纵 + 33 - 9.75 - 中号 / 2, 标, 中号, 色.字);
					else
						文本(
							左 + 宽度[i] / 2,
							纵 + 31,
							标,
							中号,
							色.字,
							`text-anchor="middle" textLength="${宽度[i]}" lengthAdjust="spacingAndGlyphs"`,
						);
					左 += 宽度[i] + 间隔;
				}
			}
			const 笔画标记 = 键笔画.get(键);
			if (笔画标记) {
				const 大小 = 笔画标记.length > 1 ? 18 : 27;
				let 右端 = 横 + 格宽 - 15;
				for (const 标记 of [...笔画标记].reverse()) {
					if (笔画.includes(标记)) {
						字形文字(
							右端 - 标记.length * 大小,
							纵 + 34 - 大小,
							标记,
							大小,
							色.字,
						);
					} else {
						文本(右端, 纵 + 32, 标记, 大小, 色.字, 'text-anchor="end"');
					}
					右端 -= 标记.length * 大小 + 8;
				}
			}
			for (const 组 of 取布局(键).组列表) {
				片段.push(
					`<g data-group="${转义XML(组.终点)}" data-irrational="${组.无理}"><title>${转义XML(组.字根.join("、"))}</title>`,
				);
				for (const [序, 名称] of 组.字根.entries()) {
					const 路径 = 取显示根图(名称);
					const 格号 = 组.起格 + 序;
					const 字横 = 横 + 正文左距 + (格号 % 每行根数) * 格距;
					const 字纵 = 纵 + 正文顶距 + Math.floor(格号 / 每行根数) * 格距;
					片段.push(
						`<svg data-root="${名称}" x="${字横}" y="${字纵}" width="${字号}" height="${字号}" viewBox="0 0 100 100"><g fill="none" stroke="${组.无理 ? 配色.无理 : 色.字}" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round">${路径标签(路径)}</g></svg>`,
					);
				}
				片段.push("</g>");
			}
			片段.push("</g>");
		}
		if (行号 === 3) {
			const 规则 = [
				{ 标题: "部件字", 行: ["声母", "首根", "余根"], 次数: 2 },
				{ 标题: "复合体字", 行: ["声母", "正根", "余根"], 次数: 2 },
			];
			for (const [序, { 标题, 行, 次数 }] of 规则.entries()) {
				const 横 = 边距 + (6 + 序) * (格宽 + 间距);
				片段.push(`<g data-rule="${标题}">`);
				矩形(横, 纵, 格宽, 高, 配色.灰.底, 配色.灰.边);
				// 键名字面中心在基线以上约 9.75；标题和正文共用同一字格。
				const 标题顶 = 纵 + 33 - 9.75 - 字号 / 2;
				字形文字(横 + 正文左距, 标题顶, 标题, 字号, 配色.灰.字, 格距);
				for (const [位, 词] of 行.entries()) {
					const 顶 = 纵 + 正文顶距 + 位 * 格距;
					字形文字(横 + 正文左距, 顶, 词, 字号, "#23384a", 格距);
					if (位 === 行.length - 1)
						文本(
							横 + 正文左距 + 词.length * 格距,
							顶 + 字号 * 0.85,
							`≤ ${次数}`,
							字号,
						);
				}
				片段.push("</g>");
			}
		}
		纵 += 高 + 间距;
	}
	function 统计字根(基本: boolean) {
		const 组 = [...分组.values()].filter(
			(组) => 键序[0].toLowerCase().includes(组.键) === 基本,
		);
		const 组数 = 基本 ? 导出指标.小集合组数 : 组.length;
		return `${组数} 组 ${组.reduce((和, 项) => 和 + 项.字根.length, 0)} 个`;
	}
	const 统计文本 = `基本字根 ${统计字根(true)}・扩展字根 ${统计字根(false)}（非声母归并 ${导出指标.补集合例外组数} 组）`;
	文本(边距, 纵 + 20, 统计文本, 15, "#617380");
	// 与左侧统计共用页脚，按 ２、３、４ 的顺序从右边界反推各组位置。
	let 图例右端 = 宽 - 边距;
	for (const 符号 of [...同笔符号.values()].reverse()) {
		const 成员 = 确保存在(同笔图例.get(符号), `缺少同笔图例：${符号}`);
		const 起点 = 图例右端 - 28 - 成员.length * 26;
		片段.push(
			`<g data-legend="${符号}" fill="none" stroke="${配色.B.字}" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round">`,
		);
		文本(起点, 纵 + 21, 符号, 22, 配色.B.字, 'stroke="none"');
		for (const [i, 名] of 成员.entries()) {
			const 路径 = 取显示根图(名)
				.map((径) => `<path d="${转义XML(径)}"/>`)
				.join("");
			片段.push(
				`<svg data-legend-root="${名}" x="${起点 + 28 + i * 26}" y="${纵 + 1}" width="24" height="24" viewBox="0 0 100 100">${路径}</svg>`,
			);
		}
		片段.push("</g>");
		图例右端 = 起点 - 24;
	}

	const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="297mm" height="210mm" viewBox="0 0 ${宽} ${页高}" role="img" aria-labelledby="title desc">
<title id="title">冰雪飞花 beta 字根图</title><desc id="desc">键序 AOEIUV;/、BPMFDTNL、GKHWJQXY、ZCSR,.。归并字根同组排列，右下两格为取码规则。</desc>
<rect width="${宽}" height="${页高}" fill="#ffffff"/>
<g font-family="PingFang SC, Noto Sans CJK SC, Source Han Sans SC, sans-serif" transform="translate(${平移横} ${平移纵}) scale(${缩放})">${片段.join("\n")}</g></svg>\n`;
	writeFileSync(`${前缀}.svg`, SVG);
	return {
		svg: SVG,
		png: 转换SVG(前缀, "png"),
		pdf: 转换SVG(前缀, "pdf"),
	};
}

type 复合体候选 = { id: string; 正部: number; 余部: string };

function 生成精简集(
	部件: readonly string[],
	复合体: readonly 复合体候选[],
): string[] {
	const 按正部 = new Map<number, 复合体候选[]>();
	const 余部首字 = new Map<string, 复合体候选>();
	for (const 字 of 复合体) {
		const 同正部 = 按正部.get(字.正部) ?? [];
		同正部.push(字);
		按正部.set(字.正部, 同正部);
		if (!余部首字.has(字.余部)) 余部首字.set(字.余部, 字);
	}
	const 匹配 = new Map<string, 复合体候选>();
	function 增广(同正部: readonly 复合体候选[], 已查余部: Set<string>): boolean {
		for (const 字 of 同正部) {
			if (已查余部.has(字.余部)) continue;
			已查余部.add(字.余部);
			const 原匹配 = 匹配.get(字.余部);
			if (!原匹配 || 增广(按正部.get(原匹配.正部) ?? [], 已查余部)) {
				匹配.set(字.余部, 字);
				return true;
			}
		}
		return false;
	}
	for (const 同正部 of 按正部.values()) 增广(同正部, new Set());

	const 保留 = new Set<string>();
	const 已匹配正部 = new Set<number>();
	for (const 字 of 匹配.values()) {
		保留.add(字.id);
		已匹配正部.add(字.正部);
	}
	for (const [正部, [首字]] of 按正部)
		if (!已匹配正部.has(正部)) 保留.add(首字.id);
	for (const [余部, 首字] of 余部首字) if (!匹配.has(余部)) 保留.add(首字.id);
	return [
		...部件,
		...复合体.filter((字) => 保留.has(字.id)).map((字) => 字.id),
	];
}

type 报告元素 = {
	label: string;
	name: string;
	key: string;
	colorRole: string;
};
type 报告字形 = {
	id: string;
	名称: string;
	别名: string[];
	minimal: string[];
	类别: "部件" | "复合体";
	正根位置?: "取前" | "取后" | "其他";
	余部拆分: 余部拆分 | "整字直取";
	笔顺?: string;
	paths: string[];
	roots: { strokes: number[]; name: string; colorRole: string }[];
	作为部件的形码: string;
	完整拆分: { 名称: string; 键: string; 笔画: number[] }[];
	分部: { id: string; 正部: boolean }[];
	行: {
		字: string;
		拼音: string;
		编码: string;
		简码?: string;
		元素: 报告元素[];
		重码同组: string[];
	}[];
};
type 报告 = {
	版本: 1;
	来源: string;
	指标: typeof 导出指标;
	统计: {
		minimal字数: number;
		字声母数: number;
		字形数: number;
		部件数: number;
		重码组数: number;
	};
	字根图: Record<string, string[]>;
	部件顺序: string[];
	精简集: string[];
	字形: 报告字形[];
	重码组: {
		编码: string;
		差异位置: number[];
		成员: { id: string; 字: string }[];
	}[];
};

function 生成基本拆分分页图(
	数据: 报告,
	部件排序键: readonly { id: string; 笔画名称: readonly 笔画名称[] }[],
): string {
	const 页宽 = 794;
	const 页高 = 1122;
	const 边距 = 28;
	const 间距 = 5;
	const 列数 = 6;
	const 栏宽 = (页宽 - 边距 * 2 - 间距 * (列数 - 1)) / 列数;
	const 部件大小 = 46;
	const 字根大小 = 18;
	const 根格宽 = 21;
	const 根格高 = 21;
	const 每行根数 = 3;
	const 内容顶 = 26;
	const 内容底 = 页高 - 28;
	const 区标题高 = 26;
	const 起笔名称 = ["横", "竖", "撇", "点", "折"];
	const 转义 = (值: string) =>
		值
			.replaceAll("&", "&amp;")
			.replaceAll("<", "&lt;")
			.replaceAll(">", "&gt;")
			.replaceAll('"', "&quot;");
	const 图形 = (
		横: number,
		纵: number,
		大小: number,
		笔画: string[],
		色: string[],
	) =>
		`<g transform="translate(${横} ${纵}) scale(${大小 / 100})" fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">\n${笔画.map((径, i) => `<path d="${转义(径)}" stroke="${色[i]}"/>`).join("")}</g>`;
	const 部件图解 = (项: 报告字形, 高: number, 字根图: 报告["字根图"]) => {
		const 笔画色 = 项.paths.map(() => "#a4aab3");
		const 根区高 = Math.ceil(项.完整拆分.length / 每行根数) * 根格高;
		const 根区顶 = (高 - 根区高) / 2;
		const 根格 = 项.完整拆分
			.map((根, i) => {
				const 色 = 基本拆分配色[i % 基本拆分配色.length];
				for (const 笔 of 根.笔画) 笔画色[笔] = 色;
				const 径 = 字根图[根.名称];
				if (!径) throw Error(`基本拆分 PDF 缺少字根图形：${项.id} ${根.名称}`);
				const 横 = 部件大小 + 6 + (i % 每行根数) * 根格宽;
				const 纵 =
					根区顶 + Math.floor(i / 每行根数) * 根格高 + (根格高 - 字根大小) / 2;
				return 图形(
					横,
					纵,
					字根大小,
					径,
					径.map(() => 色),
				);
			})
			.join("");
		return `${图形(0, (高 - 部件大小) / 2, 部件大小, 项.paths, 笔画色)}${根格}`;
	};

	const 字形 = new Map(数据.字形.map((项) => [项.id, 项]));
	type 部件项 = (typeof 部件排序键)[number] & { 字形: 报告字形 };
	const 部件区 = 起笔名称.map((): 部件项[] => []);
	for (const 键 of 部件排序键) {
		const 项 = 字形.get(键.id);
		if (!项) throw Error(`基本拆分 PDF 缺少部件：${键.id}`);
		if (项.完整拆分.length <= 1) continue;
		const 起笔 = 默认分类器[键.笔画名称[0]];
		if (!起笔) throw Error(`基本拆分 PDF 缺少首笔类别：${键.id}`);
		部件区[起笔 - 1].push({ ...键, 字形: 项 });
	}
	const 页面: string[][] = [[]];
	let 纵 = 内容顶;
	for (const [区号, 区] of 部件区.entries()) {
		区.sort(比较笔画顺序);
		for (let 起点 = 0; 起点 < 区.length; 起点 += 列数) {
			const 行 = 区.slice(起点, 起点 + 列数).map((项) => 项.字形);
			const 最大根数 = Math.max(...行.map((项) => 项.完整拆分.length));
			const 高 =
				Math.max(部件大小, Math.ceil(最大根数 / 每行根数) * 根格高) + 5;
			const 首行 = 起点 === 0;
			if (纵 + 高 + (首行 ? 区标题高 : 0) > 内容底) {
				页面.push([]);
				纵 = 内容顶;
			}
			const 本页 = 页面[页面.length - 1];
			if (首行) {
				本页.push(
					`<text x="${边距}" y="${纵 + 15}" font-size="14" font-weight="600" fill="#26394a">${起笔名称[区号]}起笔</text>`,
				);
				纵 += 区标题高;
			}
			for (const [列, 项] of 行.entries()) {
				const 横 = 边距 + 列 * (栏宽 + 间距);
				本页.push(
					`<g id="split-${转义(项.id)}" transform="translate(${横} ${纵})">${部件图解(项, 高, 数据.字根图)}</g>`,
				);
			}
			纵 += 高 + 间距;
		}
	}
	const 页序 = (i: number) => i * (页高 + 12);
	const 页标记 = 页面
		.map(
			(_, i) =>
				`<inkscape:page id="page-${i + 1}" x="0" y="${页序(i)}" width="${页宽}" height="${页高}"/>`,
		)
		.join("\n");
	const 内容 = 页面
		.map(
			(片段, i) =>
				`<g transform="translate(0 ${页序(i)})">${片段.join("\n")}</g>`,
		)
		.join("\n");
	return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" width="210mm" height="297mm" viewBox="0 0 ${页宽} ${页高}">
<sodipodi:namedview id="view">${页标记}</sodipodi:namedview>
<g font-family="PingFang SC, Noto Sans CJK SC, Source Han Sans SC, sans-serif">${内容}</g>
</svg>\n`;
}
