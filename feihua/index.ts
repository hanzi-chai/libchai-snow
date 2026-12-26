import { spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
	GF0014映射,
	创建字形ID分配器,
	合并分类器,
	合并拼写运算,
	type 基本字形数据,
	type 基本部件数据,
	复合体,
	type 复合体数据,
	type 字形,
	字符,
	字集过滤查找表,
	应用拼写运算,
	拼写运算查找表,
	是部件,
	构建字库,
	校验配置结构,
	格式化字形ID,
	type 模式,
	生成笔画路径,
	type 矢量图形数据,
	type 笔画名称,
	type 结构描述字符,
	获取原始词典,
	获取融合字形集合,
	部件,
	type 配置,
	默认数据目录,
	默认退化配置,
} from "hanzi-chai";
import { dump, load } from "js-yaml";
import { 下载字频 } from "../common/frequency.ts";
import {
	定位笔画,
	比较笔画顺序,
	笔形签名 as 生成笔形签名,
	确保存在,
	type 笔画节点 as 节点,
	路径标签,
	转义XML,
} from "../common/glyphs.ts";
import {
	type 单元,
	单元文件,
	归并文件,
	type 归并记录,
	形托文件,
	读取单元记录,
	读取归并记录,
	读取形托记录,
} from "../common/rules.ts";
import {
	loadData,
	TOTAL_ROOT_LIMIT,
	准备编码,
	type 求解字根,
	type 求解扩展拆分,
	type 求解来源,
	type 求解部件,
	type 英文键域,
	计算指标,
	计算最优简码,
	type 记忆方式,
	预算错误,
	type 飞花输入,
	默认声键,
} from "./score.ts";

// 扩展拆分规则
type 根笔位 = { root: string; strokes: number[] };
type 禁用正根 = { id: string } & (
	| 根笔位
	| { borrow: { id: string; char: string }; strokes: number[] }
);
type 末首规则 = { id: string; split: 根笔位[] };
export const 扩展规则文件 = new URL("./extended-splits.yaml", import.meta.url);

export function 正根规则(
	id: string,
	正根: string,
	strokes: number[],
): 禁用正根 {
	if (!正根.startsWith("成字-")) return { id, root: 正根, strokes };
	const [, 形, 字] = 正根.split("-");
	return { id, borrow: { id: 形, char: 字 }, strokes };
}

// 标识只用于查表，不依赖 YAML 的字段顺序或拆分的排列顺序。
function 取法标识(项: 禁用正根 | 末首规则) {
	if ("split" in 项)
		return JSON.stringify([
			项.id,
			项.split.map(({ root, strokes }) => [root, strokes]),
		]);
	return JSON.stringify([
		项.id,
		"root" in 项 ? 项.root : [项.borrow.id, 项.borrow.char],
		项.strokes,
	]);
}

function 对象(x: unknown): x is Record<string, unknown> {
	return !!x && typeof x === "object" && !Array.isArray(x);
}
function 字形号(x: unknown): x is string {
	return typeof x === "string" && /^[0-9a-f]{5}$/.test(x);
}
function 笔位(x: unknown): x is number[] {
	return (
		Array.isArray(x) &&
		x.length > 0 &&
		x.every((p, i) => Number.isSafeInteger(p) && p > (i ? x[i - 1] : 0))
	);
}
function 是禁用正根(x: unknown): x is 禁用正根 {
	if (
		!对象(x) ||
		Object.keys(x).length !== 3 ||
		!字形号(x.id) ||
		!笔位(x.strokes)
	)
		return false;
	if ("root" in x) return 字形号(x.root);
	const b = x.borrow;
	return (
		对象(b) &&
		Object.keys(b).length === 2 &&
		字形号(b.id) &&
		typeof b.char === "string" &&
		[...b.char].length === 1
	);
}
function 是末首规则(x: unknown): x is 末首规则 {
	return (
		对象(x) &&
		Object.keys(x).length === 2 &&
		字形号(x.id) &&
		Array.isArray(x.split) &&
		x.split.length >= 2 &&
		x.split.every(
			(h) =>
				对象(h) &&
				Object.keys(h).length === 2 &&
				typeof h.root === "string" &&
				/^(?:[1-5]|[0-9a-f]{5})$/.test(h.root) &&
				笔位(h.strokes),
		)
	);
}

export function 读取扩展规则(原文: string) {
	const 表 = load(原文);
	if (
		!对象(表) ||
		Object.keys(表).some(
			(k) =>
				!["disabled_heads", "enabled_last_first", "disabled_roots"].includes(k),
		)
	)
		throw Error(
			"extended-splits.yaml 只允许 disabled_heads、enabled_last_first 和 disabled_roots",
		);
	const 禁用 = 表.disabled_roots === undefined ? [] : 表.disabled_roots;
	if (
		!Array.isArray(禁用) ||
		!禁用.every(字形号) ||
		new Set(禁用).size !== 禁用.length
	)
		throw Error(
			"extended-splits.yaml 的 disabled_roots 须为不重复的字形 ID 列表",
		);
	function 索引<T extends 禁用正根 | 末首规则>(
		键: string,
		值: unknown,
		校验: (x: unknown) => x is T,
	) {
		if (!Array.isArray(值))
			throw Error(`extended-splits.yaml 的 ${键} 须为数组`);
		const 结果 = new Map<string, T>();
		for (const [i, 项] of 值.entries()) {
			const 位置 = `extended-splits.yaml 的 ${键} 第 ${i + 1} 项`;
			if (!校验(项)) throw Error(`${位置} 字段、字形 ID 或笔位无效`);
			const 标识 = 取法标识(项);
			if (结果.has(标识)) throw Error(`${位置} 重复`);
			结果.set(标识, 项);
		}
		return 结果;
	}
	return {
		禁用候选: new Set<string>(禁用),
		禁用取法: 索引("disabled_heads", 表.disabled_heads, 是禁用正根),
		启用末首: 索引("enabled_last_first", 表.enabled_last_first, 是末首规则),
	};
}

export const 输出目录 = join(import.meta.dirname, "output");
const 默认输入 = join(输出目录, "input.json");
const 小集合 = "aoeiuv;/";
const 补集合 = "bpmfdtnlgkhjqxzcsryw,.";
const 全集合 = 小集合 + 补集合;
export const 键域 = { 小集合, 补集合, 全集合 };
const 意符优先字 =
	"丕俎刈划刖列刘判刮刳刹劝功动助叩召吝否告坌垄墨姜孜对岔帛彰志忿恙息悲戏攻放政故敉敌敏敦斐斛斧斫柔桀棼欢欣欲歆毕毙汞琵瓠畋皆盆盘瞽砻硕紊翊翔翡翮聋背胡臬臭致舅蜚蟊袭裴观贡败贫赦辈辜邓邛邝邡邯邺郅郜郝郫郭郸鄣釜难雀雉雎靓靠顶项顺顼颀颁颇飒魂魄鸡鸪鸭鸹鹄鹆鹎鹑鹘默";
export const 根名 = (id: number) => `字形-${格式化字形ID(id)}`;
// ============================================================================
// 方案手写配置
// ============================================================================

const 启用字源形似强归并 = true;
// 拆分阶段按完整笔形签名核对的附加字根。
const 同形比对字根 = [
	0x00105, 0x0010a, 0x00115, 0x00124, 0x00130, 0x00143, 0x00146, 0x00170,
	0x0017d, 0x0017f, 0x00197, 0x001a1, 0x0020d, 0x00215, 0x002b5, 0x002b7,
	0x00307, 0x00308, 0x00326, 0x003a9, 0x003b2, 0x003d1, 0x00622, 0x0341b,
	0x04208, 0x04656, 0x7d104,
].map(根名);

const 同笔主根 = [根名(0x00100), 根名(0x00200), 根名(0xd89fc)] as const;
export const 同笔键 = "v;/";

const 核心基本字根集 = new Set([
	"1",
	"2",
	"3",
	"4",
	"5",
	...[
		0x00100, 0x00112, 0x00125, 0x0012f, 0x00130, 0x00139, 0x00143, 0x00144,
		0x00145, 0x00146, 0x00147, 0x0014c, 0x0014d, 0x0014f, 0x00151, 0x00156,
		0x00170, 0x00173, 0x00175, 0x00178, 0x0017e, 0x00198, 0x001a6, 0x001aa,
		0x00200, 0x00258, 0x00279, 0x0027b, 0x0027f, 0x002b0, 0x002bb, 0x002f4,
		0x003d2, 0x003e0, 0x00445, 0x0047c, 0x0451f, 0x00140, 0x00174, 0x00141,
		0x0024d, 0x002b2, 0x002e8, 0x002bc, 0x003ac, 0x0015b, 0x00551, 0x003e1,
		0xd89fb, 0x0035e, 0x001ad, 0x001ac, 0x0013a, 0xd89fc, 0x00197, 0x0036a,
		0x00126,
	].map(根名),
]);

// 印字旁（00288）和六（08107）必须落在小集合。
const 准核心字根集 = new Set(
	[
		0x00105, 0x00109, 0x0010a, 0x0010b, 0x0010c, 0x00115, 0x00119, 0x0011f,
		0x00134, 0x0013f, 0x0014e, 0x00153, 0x00154, 0x00160, 0x0016d, 0x0016e,
		0x00188, 0x0018d, 0x0019b, 0x0019c, 0x0019f, 0x0020e, 0x00222, 0x00227,
		0x0023b, 0x00240, 0x00245, 0x00246, 0x0027c, 0x0027d, 0x00284, 0x00287,
		0x00291, 0x002a9, 0x002b5, 0x002db, 0x00308, 0x0031e, 0x00325, 0x00326,
		0x00352, 0x00353, 0x00395, 0x003a7, 0x00401, 0x00407, 0x00429, 0x00436,
		0x00519, 0x0121e, 0x0536a, 0x0810c, 0x08114, 0x0820a, 0x08217, 0x2a009,
		0x00288, 0x08107, 0x002ff, 0x0070e,
	].map(根名),
);

const 自洽完整正根集 = new Set(
	[
		0x00100, 0x00105, 0x00109, 0x0010a, 0x0010b, 0x00112, 0x00115, 0x0011f,
		0x00124, 0x00125, 0x00127, 0x0012c, 0x0012f, 0x00130, 0x00134, 0x00137,
		0x00139, 0x0013f, 0x00143, 0x00144, 0x00145, 0x00146, 0x00147, 0x0014c,
		0x0014d, 0x0014e, 0x0014f, 0x00151, 0x00153, 0x00154, 0x0016d, 0x0016e,
		0x00170, 0x00171, 0x00173, 0x00175, 0x00176, 0x0017d, 0x0017e, 0x0017f,
		0x00188, 0x00189, 0x00197, 0x00198, 0x0019b, 0x0019c, 0x001a3, 0x001a5,
		0x001aa, 0x00201, 0x0020d, 0x0020e, 0x00210, 0x00215, 0x0021d, 0x00224,
		0x00227, 0x00229, 0x0022e, 0x00246, 0x00250, 0x00251, 0x00254, 0x00258,
		0x00261, 0x00262, 0x0027c, 0x0027d, 0x0027e, 0x0027f, 0x00284, 0x00287,
		0x0028d, 0x0028f, 0x00290, 0x00291, 0x002a2, 0x002a5, 0x002a8, 0x002a9,
		0x002ae, 0x002af, 0x002b2, 0x002b5, 0x002b7, 0x002bb, 0x002be, 0x002c2,
		0x002c7, 0x002ca, 0x002ce, 0x002da, 0x002ef, 0x002f0, 0x002f1, 0x002f4,
		0x00307, 0x00308, 0x00316, 0x0031c, 0x0031e, 0x00325, 0x00326, 0x0032b,
		0x0032d, 0x00337, 0x00339, 0x0033d, 0x00340, 0x00342, 0x00347, 0x0034f,
		0x00355, 0x00366, 0x00368, 0x0036a, 0x00371, 0x0037c, 0x00385, 0x00386,
		0x0038a, 0x0038e, 0x0038f, 0x00395, 0x00399, 0x003a1, 0x003a7, 0x003a9,
		0x003b2, 0x003d1, 0x003d2, 0x003d9, 0x003dd, 0x003e0, 0x003e3, 0x003e6,
		0x003e9, 0x003f6, 0x00401, 0x00405, 0x00409, 0x0041d, 0x00435, 0x00436,
		0x00448, 0x00451, 0x00464, 0x00478, 0x00479, 0x00486, 0x0048d, 0x0048e,
		0x00493, 0x00499, 0x004ae, 0x004b9, 0x004c2, 0x004cd, 0x00500, 0x00507,
		0x0050b, 0x00519, 0x0053c, 0x0054e, 0x00551, 0x00552, 0x0055b, 0x0055c,
		0x00564, 0x00572, 0x0061c, 0x00622, 0x0063c, 0x00646, 0x00647, 0x0070c,
		0x00711, 0x00721, 0x00803, 0x01391, 0x01544, 0x016f1, 0x01868, 0x01933,
		0x0221f, 0x02224, 0x02607, 0x02a1a, 0x0341b, 0x0341c, 0x04208, 0x0422b,
		0x04414, 0x0442b, 0x04476, 0x04656, 0x0536a, 0x08107, 0x08217, 0x08324,
		0x08325, 0x08405, 0x08421, 0x08422, 0x09139, 0x0930e, 0x0f325, 0x1010f,
		0x1011b, 0x12338, 0x1243f, 0x1282f, 0x15306, 0x1850e, 0x19104, 0x1910a,
		0x1930b, 0x1940a, 0x1a402, 0x1b111, 0x1c400, 0x1c60c, 0x1d100, 0x1d217,
		0x1e103, 0x1e263, 0x1e353, 0x1e355, 0x1e3ed, 0x1e45f, 0x1f500, 0x20243,
		0x2032d, 0x20348, 0x21507, 0x22300, 0x2420f, 0x25116, 0x28104, 0x2a009,
		0x2a210, 0x2a41f, 0x34204, 0x3c200, 0x41800, 0x46105, 0x48000, 0x4a301,
		0x4a413, 0x4d324, 0x51609, 0x5160b, 0x56727, 0x60118, 0x6610c, 0x6d678,
		0x7331b, 0x73639, 0x75311, 0x7d104, 0x8420a, 0x84705, 0x86618, 0x8a204,
		0x8d105, 0x8e53e, 0x9a100, 0xa8200,
		// 冁、商、彦、哿、勰、乖、冀、印、叛、孰、弑、弼、毓的正根。
		0x03632, 0x0810c, 0x08329, 0x1e102, 0x66346, 0x15204, 0x00288, 0x004b1,
		0x27405, 0x0445c, 0x48101, 0x50100, 0x15217, 0x18207,
		// 焉、繇、蠲、黎、赣、羹、臧、舒、舜、舞、懿、野、颦、掰的正根。
		0x00416, 0x0064b, 0x6c416, 0x0044e, 0x7550c, 0x7b328, 0x0070e, 0x00436,
		0x87106, 0x24209, 0x97400, 0x00631, 0x1852d, 0x0c112,
		// 补齐分析字库中用作复合体首部或末部的小集合必要根，含嵌套复合体。
		0x0011d, 0x00121, 0x00156, 0x00158, 0x00178, 0x0019f, 0x001a6, 0x00200,
		0x00222, 0x00234, 0x0023b, 0x00240, 0x00245, 0x00279, 0x0027b, 0x002b0,
		0x00352, 0x00353, 0x0036b, 0x00407, 0x00429, 0x0047c, 0x0121e, 0x0451f,
		0x08114, 0x0820a,
	].map(根名),
);

// 以下两组与自洽完整正根同等参与分部，仅落键和归并资格有别。
const 补集合必要正根 = [
	0x00456, 0x00457, 0x00317, 0x25203, 0x5d206, 0x4260f, 0x00554, 0x1e22b,
	0x00299,
].map(根名);
// 仅供取正根，不额外开放整字直取、基本拆分或归并。
export const 独立正根 = [0x00107, 0x00452, 0x0810e, 0x15104].map(根名);

const 补充读音 = new Map([
	[0xa8200, "biao1"], // 髟
	[0x21507, "zhu4"], // 壴
	[0x46105, "yan3"], // 旅字框按㫃取音
]);
const 初始映射: Record<string, string> = {
	...Object.fromEntries([..."eiuoa"].map((k, i) => [String(i + 1), k])),
	...Object.fromEntries(
		Object.entries(默认声键).map(([声, 键]) => [`声-${声}`, 键]),
	),
	"声-0": "r",
};

const 结构 = (operator: 结构描述字符, ...references: 模式[]): 模式 => ({
	operator,
	references,
});
const 变量 = (variable: number, id_set?: number[]): 模式 =>
	id_set ? { variable, id_set } : { variable };
const 三分 = (
	id: number,
	a: number,
	b: number,
	c: number,
	name?: string,
): 复合体数据 => ({
	id,
	...(name ? { name } : {}),
	type: "compound",
	operator: "⿳",
	references: [{ id: a }, { id: b }, { id: c }],
});
const 框 = (
	id: number,
	x0?: number,
	x1?: number,
	y0?: number,
	y1?: number,
) => ({
	id,
	...(x0 !== undefined ? { xbegin: x0 } : {}),
	...(x1 !== undefined ? { xend: x1 } : {}),
	...(y0 !== undefined ? { ybegin: y0 } : {}),
	...(y1 !== undefined ? { yend: y1 } : {}),
});
const 渊字边外框 = 0x00139;
const 胤字框 = 0x0014f;

const 笔 = (
	feature: 笔画名称,
	x: number,
	y: number,
	...cmds: Array<
		["h" | "v", number] | ["c", number, number, number, number, number, number]
	>
) => ({
	feature,
	start: [x, y] as [number, number],
	curveList: cmds.map(([command, ...parameterList]) =>
		command === "c"
			? {
					command,
					parameterList: parameterList as [
						number,
						number,
						number,
						number,
						number,
						number,
					],
				}
			: { command, parameterList: parameterList as [number] },
	),
});
const 人冠 = (id: number, 冠底: number, 其余: 矢量图形数据): 基本部件数据 => {
	const h = 冠底 - 8;
	return {
		id,
		type: "component",
		operator: undefined,
		references: undefined,
		strokes: [
			笔("撇", 50, 8, [
				"c",
				-12,
				Math.round(h * 0.45),
				-28,
				Math.round(h * 0.8),
				-45,
				h,
			]),
			笔("捺", 50, 8, [
				"c",
				12,
				Math.round(h * 0.45),
				28,
				Math.round(h * 0.8),
				45,
				h,
			]),
			...其余,
		],
	};
};

export const 共享数据 = JSON.parse(
	readFileSync(join(默认数据目录, "glyphs.json"), "utf8"),
) as 基本字形数据[];
export const 共享字形 = new Map(共享数据.map((形) => [形.id, 形]));
const 共享字符 = JSON.parse(
	readFileSync(join(默认数据目录, "characters.json"), "utf8"),
);

export const 飞花退化笔名: Partial<Record<笔画名称, 笔画名称>> = {
	...默认退化配置.feature,
	平捺: "平点",
};

export function 笔形签名(件: 部件, 索引: number[]) {
	return 生成笔形签名(件, 索引, 飞花退化笔名);
}

const 方案: 配置 = {
	version: "0.3",
	source: null,
	info: {
		name: "冰雪飞花",
		author: "谭淞宸",
		version: "0.4.0",
		description: "让二码顶再次伟大",
	},
	analysis: { degenerator: { ...默认退化配置, feature: 飞花退化笔名 } },
	form: {
		alphabet: 全集合,
		mapping: 初始映射,
		mapping_space: {
			"声-0": [..."bpmfdtnlgkhwjqxyzcsr"].map((value) => ({ value, score: 0 })),
		},
	},
	encoder: {
		max_length: 4,
		sources: {},
		conditions: {},
	},
	algebra: {
		声: [
			{
				type: "xform",
				from: "^([bpmfdtnlgkhjqxzcsryw]?).*$",
				to: "$1",
			},
			{ type: "xform", from: "^$", to: "0" },
		],
	},
	data: {
		glyph_algebra: [
			{
				from: 结构("⿱", 结构("⿱", 0x002a6, 0x00258), 变量(1)),
				to: 结构("⿳", 0x002a6, 0x00258, 变量(1)),
			},
			{
				from: 结构("⿳", 0x00000, 0x00258, 变量(1)),
				to: 结构("⿱", 0x0121e, 变量(1)),
			},
			{
				from: 结构("⿸", 0x35305, 变量(1)),
				to: 结构("⿸", 0x002a5, 结构("⿱", 0x00326, 变量(1))),
			},
			{
				from: 结构("⿲", 0x0027e, 变量(1), 0x00203),
				to: 结构("⿴", 0x3c200, 变量(1)),
			},
			{
				from: 结构("⿳", 0x0016e, 变量(1), 0x003bd),
				to: 结构("⿴", 0x08325, 变量(1)),
			},
			{
				from: 结构(
					"⿰",
					0x0810e,
					结构(
						"⿱",
						0x00134,
						变量(
							1,
							[
								0x002ce, 0x002d7, 0x00333, 0x0038e, 0x003be, 0x003c0, 0x00487,
								0x004c8, 0x0163a, 0x08429, 0x15214, 0x25116, 0x2540d,
							],
						),
					),
				),
				to: 结构("⿸", 0x46105, 变量(1)),
			},
		],
		glyphs: [
			// 交按「六、乂」组合后融合。
			{
				id: 0x0831f,
				type: "compound",
				operator: "⿱",
				references: [框(0x08107, 0, 100, 0, 57), 框(0x00144, 10, 90, 42, 99)],
			},
			// 局按尸包围局字心（⿹㇆口）分部。
			{
				id: 0xd7113,
				type: "compound",
				operator: "⿸",
				references: [框(0x002c2), 框(0x1e00b)],
			},
			// 真按「十、具」组合后融合，十的竖与具的顶横相接。
			{
				id: 0x1870e,
				type: "compound",
				operator: "⿱",
				references: [
					框(0x00105, 0, 100, 3, 24),
					{ ...框(0x02622, 0, 100, 21, 100), attach_to_previous: true },
				],
			},
			{
				id: 0x0832b,
				name: "帝字头",
				type: "compound",
				operator: "⿱",
				// 复用「立无横」，保留帝字头原有的六笔坐标。
				references: [
					{ id: 0x0810c, ybegin: 1, yend: 70 },
					{ id: 0x00175, ybegin: 44, yend: 112, attach_to_previous: true },
				],
			},
			{
				id: 0x0445f,
				type: "compound",
				operator: "⿻",
				// 兆按先里后外取儿、率字腰，书写仍按原笔顺交错。
				references: [框(0x0014f, 26, 74, -4, 100), 框(0x003d2, -5, 105, 8, 72)],
				strokes: [
					{ index: 0, from: 0, to: 0 },
					{ index: 1, from: 0, to: 1 },
					{ index: 0, from: 1, to: 1 },
					{ index: 1, from: 2, to: 3 },
				],
			},
			人冠(0x60116, 46, [
				笔("横", 20, 44, ["h", 60]),
				笔("横", 20, 66, ["h", 60]),
				笔("竖", 50, 44, ["v", 46]),
				笔("横", 8, 90, ["h", 84]),
			]),
			人冠(0x04543, 42, [
				笔("横", 24, 38, ["h", 52]),
				笔("横", 9, 57, ["h", 82]),
				笔("竖钩", 50, 38, ["v", 54]),
				笔("撇", 31, 68, ["c", -6, 9, -14, 17, -22, 22]),
				笔("点", 68, 68, ["c", 10, 7, 18, 15, 23, 22]),
			]),
			人冠(0x04656, 40, [
				笔("横", 25, 38, ["h", 50]),
				笔("横", 11, 58, ["h", 78]),
				笔("竖", 50, 38, ["v", 52]),
				笔("点", 23, 65, ["c", 4, 8, 8, 18, 10, 25]),
				笔("撇", 77, 65, ["c", -3, 9, -8, 20, -12, 25]),
				笔("横", 7, 90, ["h", 86]),
			]),
			人冠(0x87106, 39, [
				笔("横", 26, 33, ["h", 48]),
				笔("横", 10, 49, ["h", 80]),
				笔("竖", 50, 33, ["v", 33]),
				笔("竖", 22, 66, ["v", 24]),
				笔("横折", 22, 66, ["h", 56], ["v", 24]),
				笔("横", 22, 90, ["h", 56]),
			]),
			{
				id: 0x0062a,
				type: "compound",
				operator: "⿻",
				references: [框(0x19104, 0, 100, 11, 29), 框(0x00201, 0, 100, 4, 100)],
			},
			{
				id: 0x38500,
				type: "compound",
				operator: "⿹",
				references: [框(0x38100), 框(0x0221f)],
			},
			三分(0xaae06, 0xaa817, 0x00146, 0x00366),
			三分(0x016f1, 0x0014e, 0x00464, 0x00000),
			三分(0x21507, 0x0020f, 0x00258, 0x002a9),
			三分(0x19507, 0x0011f, 0x0036a, 0x00105),
			三分(0x19707, 0x0011f, 0x0036a, 0x0032b),
			{
				id: 0x1c50a,
				type: "compound",
				operator: "⿱",
				references: [框(0x1c209, 0, 100, -2, 65), 框(0x00200, 0, 100, 62, 102)],
			},
			{
				id: 0x0143e,
				type: "compound",
				operator: "⿴",
				references: [
					框(0x00100, 0, 100, -12, 112),
					框(0x0036a, 19, 81, 15, 87),
				],
				strokes: [{ index: 0, to: 0 }, { index: 1 }, { index: 0, from: 1 }],
			},
			{
				id: 0x2552e,
				type: "compound",
				operator: "⿱",
				references: [框(0x2521b), 框(0x00250)],
			},
			{
				id: 0x1a309,
				type: "compound",
				operator: "⿱",
				references: [框(0x0014e), 框(0x1b10f)],
			},
			{
				id: 0x12a26,
				type: "compound",
				operator: "⿱",
				references: [框(0x0014e), 框(0x1b826)],
			},
			{
				id: 0x73942,
				type: "compound",
				operator: "⿳",
				references: [
					框(0x7321b, 0, 100, -1, 65),
					框(0x00146, 0, 100, 45, 104),
					框(0x0044e, 26, 75, 69, 98),
				],
			},
			{
				id: 0x0465c,
				name: "渊字边",
				type: "compound",
				operator: "⿴",
				references: [
					框(渊字边外框, 0, 100, 0, 100),
					框(0x00572, 19, 96, 0, 100),
				],
				strokes: [{ index: 0, to: 0 }, { index: 1 }, { index: 0, from: 1 }],
			},
			{
				id: 0x04771,
				type: "compound",
				operator: "⿴",
				references: [框(胤字框, 0, 100, 0, 100), 框(0x34307, 12, 82, 0, 100)],
				strokes: [{ index: 0, to: 0 }, { index: 1 }, { index: 0, from: 1 }],
			},
			三分(0x8cd85, 0x00215, 0x1e22a, 0x00721),
			三分(0x0e704, 0x00215, 0x00478, 0x00175, "瞢字头"),
			三分(0x01436, 0x00215, 0x00175, 0x00000),
			{
				id: 0xd83d2,
				type: "compound",
				operator: "⿱",
				references: [框(0x01436), 框(0x00622)],
			},
			三分(0xd832f, 0x00215, 0x00721, 0x00198),
			三分(0x2fb05, 0x002f4, 0x1f104, 0x05576),
			三分(0x57c0f, 0x2a009, 0x00478, 0x2940a),
			三分(0x3d42f, 0x00170, 0x00258, 0x003e9),
			三分(0x0e500, 0x0020f, 0x00258, 0x00175, "薹字腰"),
			三分(0x1e75e, 0x00258, 0x00105, 0x1f20e),
			三分(0x28878, 0x002b5, 0x003e9, 0x00459),
			{
				id: 0x0da10,
				name: "璺字头无冖",
				type: "compound",
				operator: "⿴",
				references: [框(0x0451f), 框(0x0d30d, 21, 79, 3, 92)],
				strokes: [{ index: 0, to: 3 }, { index: 1 }, { index: 0, from: 4 }],
			},
			{
				id: 0x0ef4d,
				type: "compound",
				operator: "⿵",
				references: [框(0x25f2c, 0, 100, 0, 100), 框(0x003d9, 25, 75, 80, 97)],
			},
			{
				id: 0x0c808,
				name: "寡字底",
				type: "compound",
				operator: "⿵",
				references: [框(0x0c603), 框(0x00188)],
			},
			三分(0x6653f, 0x00170, 0x00464, 0x0121e),
			{
				id: 0x0f427,
				name: "率无亠无十",
				type: "compound",
				operator: "⿴",
				references: [框(0x003d2, 0, 100, 0, 100), 框(0x002f3, 33, 66, 0, 100)],
				strokes: [{ index: 1 }, { index: 0 }],
			},
			{
				id: 0x00721,
				type: "compound",
				operator: "⿰",
				references: [框(0x00137, -16, 61, 0, 100), 框(0x0056a, 13, 106, 7, 97)],
			},
			{
				id: 0x00909,
				type: "compound",
				operator: "⿸",
				references: [框(0xd8a00, 0, 100, 0, 100), 框(0x0056a, 13, 106, 24, 98)],
			},
			{
				id: 0x7550c,
				type: "compound",
				operator: "⿱",
				references: [框(0x75311), 框(0x00105)],
			},
			{
				id: 0x01c6e,
				type: "compound",
				operator: "⿴",
				references: [框(0x0489b, 0, 100, 0, 100), 框(0x00340, 23, 77, 15, 65)],
				strokes: [
					{ index: 0, from: 0, to: 3 },
					{ index: 1 },
					{ index: 0, from: 4 },
				],
			},
		],
		fusion: [
			0x03525, 0x0536a, 0x04476, 0x0451f, 0xa4106, 0x05706, 0x0810c, 0x0341c,
			0x2a009, 0x08313, 0x08329, 0x60118, 0x03522, 0x0341f, 0x1e103, 0x04208,
			0x0f005, 0x08217, 0x0810e, 0x1b111, 0x3310c, 0x25116, 0x0341b, 0x1850c,
			0x0820a, 0x1e263, 0x0489b, 0x1840b, 0x08114, 0x2a210, 0x1c400, 0x1c405,
			0x1d217, 0x0163a, 0x08107, 0x1d100, 0x04521, 0x0142f, 0x1d203, 0x02622,
			0x0262f, 0x0c221, 0x6a10b, 0x1d201, 0x1b117, 0x1d218, 0x0343a, 0x03321,
			0x03420, 0x01391, 0x04432, 0x03410, 0x03626, 0x34204, 0x0064b, 0x0930e,
			0x1c60c, 0x0252d, 0x0121e, 0x08204, 0x00483, 0x00387, 0x00486, 0x00549,
			0x00550, 0x0056f, 0x1870e,
			// 卞、卡、令、矛、百、交、兔、虽
			0x003d0, 0x00443, 0x04349, 0x004cd, 0x48101, 0x0831f, 0x1253c, 0x1e57f,
		],
		character_set: "minimal",
		glyph_sources: ["G"],
	},
};

// ============================================================================
// 数据类型与核心算法
// ============================================================================

export type 根 = {
	名称: string;
	落键: keyof typeof 键域;
	核心: boolean;
	准核心?: boolean;
	备选: boolean;
};

type 请求 = { 字根: string } | { 部件: number };
type 分部 = {
	id: number;
	正部: number;
	正根: 请求;
	余部: number[];
	余根: { 部件: number; 数量: number }[];
};
type 候选 = { 笔画: number[]; 字根: string[] };
export type 扩展正根 = {
	正根: string;
	借音?: { 拼音: string; 声母: string };
};
type 扩展拆法展示 = 扩展正根 & { 正根笔画: number[]; 余根: number[] };
export type 部件输入 = {
	id: number;
	单元: 单元[];
	候选: 候选[];
	拆分: number[][];
	扩展拆法?: 扩展拆法展示[];
};
export type 字输入 = { 字: string; 字形: number; 声母: string[] };

type 飞花展示数据 = {
	配置: 配置;
	读音频数: Map<string, Map<string, number>>;
	同笔主根: [string, string, string];
	折叠映射: Record<string, string>;
	折叠成员: Record<string, string[]>;
	部件: 部件输入[];
	字: 字输入[];
};

function 重排特征(件: 部件) {
	const { 新关系矩阵, 划分, 子图关系矩阵 } = 件.拓扑;
	const 笔名 = 件.笔画列表.map(
		({ feature }) => 飞花退化笔名[feature] ?? feature,
	);
	const 子图: number[] = [];
	for (const [i, 笔画] of 划分.entries()) for (const p of 笔画) 子图[p] = i;
	const 可重排 = 新关系矩阵.every((行, i) =>
		行.every((v, j) => (v === undefined) === (新关系矩阵[j][i] === undefined)),
	);
	const 关系 = 新关系矩阵.map((行, i) =>
		行.map((v, j) =>
			JSON.stringify([
				v,
				可重排 && 子图[i] !== 子图[j] ? 子图关系矩阵[子图[i]][子图[j]] : null,
			]),
		),
	);
	const 指纹 = 笔名.map((名, i) =>
		JSON.stringify([
			名,
			笔名.map((邻, j) => JSON.stringify([邻, 关系[i][j], 关系[j][i]])).sort(),
		]),
	);
	return { 件, 关系, 指纹, 分组: JSON.stringify([...指纹].sort()) };
}

function 查重排(
	原: ReturnType<typeof 重排特征>,
	目标: ReturnType<typeof 重排特征>,
	目标签名: string,
): number[] | undefined {
	const 笔顺: number[] = [];
	const 已用 = new Set<number>();
	const 对应 = 目标.指纹.map((v) =>
		原.指纹.flatMap((f, i) => (v === f ? [i] : [])),
	);
	const 搜索 = (): boolean => {
		const 位 = 笔顺.length;
		if (位 === 对应.length) return 笔形签名(原.件, 笔顺) === 目标签名;
		for (const p of 对应[位]) {
			if (
				已用.has(p) ||
				!笔顺.every(
					(前, i) =>
						原.关系[p][前] === 目标.关系[位][i] &&
						原.关系[前][p] === 目标.关系[i][位],
				)
			)
				continue;
			笔顺.push(p);
			已用.add(p);
			if (搜索()) return true;
			已用.delete(p);
			笔顺.pop();
		}
		return false;
	};
	return 搜索() ? 笔顺 : undefined;
}

export function 按展开笔画取部件(形: 字形): 部件 {
	return 是部件(形)
		? 形
		: new 部件({
				id: 形.id,
				type: "component",
				operator: undefined,
				references: undefined,
				strokes: 形.图形盒子.获取笔画列表(),
			});
}

export function 读取配置() {
	return {
		归并: readFileSync(归并文件, "utf8"),
		形托: readFileSync(形托文件, "utf8"),
		扩展规则: readFileSync(扩展规则文件, "utf8"),
		单元: readFileSync(单元文件, "utf8"),
	};
}
export type 配置原文 = ReturnType<typeof 读取配置>;

function 读取形似归并(配置: 归并记录[]) {
	const 名称 = (id: string) => {
		if (/^[1-5]$/.test(id)) return id;
		return `字形-${id}`;
	};
	// 每条记录独立定义普通归并的范围。非字源强约束按对称同键组导出，不再区分主根与固定附形。
	const 记录 = 配置.map(({ type: 原因, group, strong, fold }, id) => ({
		id,
		原因,
		成员: group.map(名称),
		强: !!strong && (原因 !== "字源" || 启用字源形似强归并),
		折叠: !!fold,
	}));
	const 非字源强类: string[][] = [];
	const 字源强类: string[][] = [];
	for (const { 原因, 成员, 强 } of 记录) {
		if (!强) continue;
		if (原因 === "字源") 字源强类.push(成员);
		else 非字源强类.push(成员);
	}
	return { 非字源强类, 字源强类, 记录 };
}

// 正根按冻结后的视觉主根逐字计数，不展开多音字或部件拆分。
function 统计弱字根({
	roots,
	chars,
	same_key_groups,
	same_zone_groups,
}: 飞花输入) {
	const 唯一用字 = new Map<string, string>();
	for (const 字 of chars) {
		const 正根 = 字.sources?.[0];
		if (!正根 || !("root" in 正根)) continue;
		唯一用字.set(正根.root, 唯一用字.has(正根.root) ? "" : 字.char);
	}
	// 自身只用一次时，同一强归并组内另有正根用字即可排除弱字根。
	const 同组多用 = new Set<string>();
	for (const 组 of [...same_key_groups, ...same_zone_groups]) {
		const 正根 = 组.filter((id) => 唯一用字.has(id));
		if (正根.length > 1) for (const id of 正根) 同组多用.add(id);
	}
	const 弱字根 = new Map<string, string>();
	for (const { id, domain } of roots) {
		if (同组多用.has(id)) continue;
		const 字 = 唯一用字.get(id);
		if (字 && (domain === "full" || domain === "complement"))
			弱字根.set(id, 字);
	}
	return 弱字根;
}

function 局部约束(部件列表: 部件输入[], 字形: 部件[]): number[][][] {
	const 类表 = new Map<string, Map<string, Set<number>>>();
	let 编号 = 0;
	for (const [i, 件] of 部件列表.entries()) {
		const 缓存 = new Map<number, string>();
		const 笔数 = 字形[i].笔画数();
		for (const 分法 of 件.拆分) {
			const 根组 = 分法.map((j) => 件.候选[j]);
			const 归属: 候选[] = [];
			for (const 根 of 根组) for (const p of 根.笔画) 归属[p] = 根;
			for (const 首根 of 根组) {
				const 首 = 首根.笔画[0];
				const 所见 = new Set<候选>();
				let 覆盖 = 0;
				for (let 末 = 首; 末 <= 笔数; 末++) {
					const 根 = 归属[末];
					if (根.笔画[0] < 首) break;
					if (!所见.has(根)) {
						所见.add(根);
						覆盖 += 根.笔画.length;
					}
					if (覆盖 !== 末 - 首 + 1) continue;
					const 键 = 首 * (笔数 + 1) + 末;
					let 签名 = 缓存.get(键);
					if (签名 === undefined) {
						const 拓扑签名 = 笔形签名(
							字形[i],
							Array.from({ length: 覆盖 }, (_, k) => 首 - 1 + k),
						);
						const 单元 = 件.单元
							.filter((g) => 首 <= g.strokes[0] && g.strokes[0] <= 末)
							.map((g) => ({
								类别: g.type,
								笔位: g.strokes.map((p) => p - 首).sort((a, b) => a - b),
							}))
							.sort((a, b) => a.笔位[0] - b.笔位[0]);
						签名 = JSON.stringify([拓扑签名, 单元]);
						缓存.set(键, 签名);
					}
					const 拆法 = JSON.stringify(
						[...所见].map((r) => [r.字根[0], r.笔画.map((p) => p - 首)]),
					);
					const 类 = 类表.get(签名) ?? new Map<string, Set<number>>();
					类表.set(签名, 类);
					const 组 = 类.get(拆法) ?? new Set<number>();
					类.set(拆法, 组);
					组.add(编号);
				}
			}
			编号++;
		}
	}
	return [...类表.values()]
		.filter((类) => 类.size > 1)
		.map((类) => [...类.values()].map((组) => [...组]));
}

// 若互斥两项同时可行，则它们用到的所有根必在小集合。
// 只要其中一件已有更靠前的可行拆分，这对冲突就在所有布局下不可达。
function 校验局部一致性(
	部件: 部件输入[],
	字形: 部件[],
	输入: 飞花输入,
	必选: ReadonlySet<string>,
) {
	const 地址 = 输入.components.flatMap((件) =>
		件.splits.map((分, i) => ({ 件, 分, i })),
	);
	for (const 类 of 局部约束(部件, 字形)) {
		for (const [j, 组] of 类.entries())
			for (const 另一组 of 类.slice(j + 1)) {
				for (const a of 组)
					for (const b of 另一组) {
						const 甲 = 地址[a],
							乙 = 地址[b];
						if (甲.件 === 乙.件) continue;
						const 可用 = (r: string) =>
							必选.has(r) || 甲.分.includes(r) || 乙.分.includes(r);
						if (
							[甲, 乙].some(({ 件, i }) =>
								件.splits.slice(0, i).some((分) => 分.every(可用)),
							)
						)
							continue;
						throw Error(
							`基本拆分可能冲突：${甲.件.id} #${甲.i} 与 ${乙.件.id} #${乙.i}`,
						);
					}
			}
	}
}

export function 笔名键(笔画: { feature: 笔画名称 }[]) {
	return 笔画.map(({ feature }) => 飞花退化笔名[feature] ?? feature).join(",");
}

// 仅放行列出的完整笔位组合，按宿主原笔顺从 1 起算，仍须保全单元。
const 跳笔例外 = new Map<number, number[][]>([
	[0x0051f, [[1, 2, 4, 5, 6]]], // 戌取戊
	[0x00524, [[1, 2, 4, 5, 6]]], // 戍取戊
	[0x00526, [[1, 2, 4, 5, 6]]], // 成取戊
	[
		0x00573,
		[
			[1, 3, 5],
			[2, 4, 6],
		],
	], // 州取三点、川
	[0x00727, [[4, 7, 8]]], // 肃
]);

export function 穷举候选(
	件: 部件,
	单元列表: 单元[],
	位置: "正根" | number[] = [],
	枚举?: (
		原笔位: number[],
		原子: number[][],
		登记: (笔序: number[]) => void,
	) => void,
) {
	// 正根只需保全单元。基本拆分和余拆还要按剩余笔序检查间隙。
	const 已取 = 位置 === "正根" ? [] : 位置;
	const 原笔位 = 件.笔画列表.map((_, i) => i).filter((p) => !已取.includes(p));
	const 原子 = 单元列表
		.filter((组) => !已取.includes(组.strokes[0] - 1))
		.map((组) => 组.strokes.map((p) => 原笔位.indexOf(p - 1)));
	const 例外 = 跳笔例外.get(件.id);
	const 单元间隙 = 原子
		.map((组) => [...组].sort((a, b) => a - b))
		.flatMap((组) =>
			组.slice(1).flatMap((右, i) => (右 > 组[i] + 1 ? [[组[i], 右]] : [])),
		);
	const 已用 = new Set(原子.flat());
	for (let p = 0; p < 原笔位.length; p++) if (!已用.has(p)) 原子.push([p]);
	const 间隙可归因 = (笔画: number[]) =>
		笔画.slice(1).every((右, i) => {
			const 左 = 笔画[i];
			return (
				右 === 左 + 1 ||
				单元间隙.some(
					([起, 止]) =>
						起 <= 左 && 右 <= 止 && 笔画.includes(起) && 笔画.includes(止),
				)
			);
		});
	const 列表: { 笔画: number[]; 签名: string; 笔名: string }[] = [];
	const 登记 = (笔序: number[]) => {
		if (
			位置 !== "正根" &&
			!间隙可归因(笔序) &&
			!例外?.some(
				(组) =>
					组.length === 笔序.length &&
					笔序.every((p, i) => 原笔位[p] + 1 === 组[i]),
			)
		)
			return;
		const 笔画 = 笔序.map((p) => 原笔位[p]);
		列表.push({
			笔画,
			签名: 笔形签名(件, 笔画),
			笔名: 笔名键(笔画.map((i) => 件.笔画列表[i])),
		});
	};
	if (枚举) 枚举(原笔位, 原子, 登记);
	else {
		const 遍历 = (位: number, 已选: number[]) => {
			if (位 === 原子.length) {
				if (已选.length) 登记([...已选].sort((a, b) => a - b));
				return;
			}
			遍历(位 + 1, 已选);
			遍历(位 + 1, [...已选, ...原子[位]]);
		};
		遍历(0, []);
	}
	return 列表.sort(
		(a, b) =>
			a.笔画[0] - b.笔画[0] ||
			b.笔画.length - a.笔画.length ||
			a.签名.localeCompare(b.签名),
	);
}

export function 合法拆分(笔数: number, 候选列表: 候选[]): number[][] {
	const 掩码 = 候选列表.map((h) =>
		h.笔画.reduce((v, p) => v | (2 ** (p - 1)), 0),
	);
	const 按首笔 = Array.from({ length: 笔数 }, (_, p) =>
		掩码.flatMap((m, i) => (m & (2 ** p) ? [i] : [])),
	);
	const 缓存 = new Map<number, number[][]>([[0, [[]]]]);
	const 枚举 = (剩余: number): number[][] => {
		const 已有 = 缓存.get(剩余);
		if (已有) return 已有;
		const 首笔 = 31 - Math.clz32(剩余 & -剩余);
		const 结果: number[][] = [];
		for (const i of 按首笔[首笔])
			if ((剩余 & 掩码[i]) === 掩码[i])
				for (const 后 of 枚举(剩余 ^ 掩码[i])) 结果.push([i, ...后]);
		缓存.set(剩余, 结果);
		return 结果;
	};
	return 枚举(2 ** 笔数 - 1);
}

function 有跳笔(分: number[], 候选: 候选[]) {
	// 候选笔位严格递增，首末笔覆盖的区间长度等于笔数时连续。
	return 分.some((i) => {
		const { 笔画 } = 候选[i];
		return 笔画[笔画.length - 1] - 笔画[0] + 1 !== 笔画.length;
	});
}

function 比较拆分优先级(a: number[], b: number[], 候选: 候选[]) {
	if (a.length !== b.length) return a.length - b.length;
	const 差 = Number(有跳笔(a, 候选)) - Number(有跳笔(b, 候选));
	if (差) return 差;
	for (let i = 0; i < a.length; i++) {
		const 笔数差 = 候选[b[i]].笔画.length - 候选[a[i]].笔画.length;
		if (笔数差 !== 0) return 笔数差;
	}
	return 0;
}

// 每个笔位组在认同后只有一个根。尚未分配编号的根用完整笔形签名比较。
export function 剪枝拆分(
	候选: 候选[],
	拆分: number[][],
	必在小集合: ReadonlySet<string>,
) {
	拆分.sort((a, b) => 比较拆分优先级(a, b, 候选));
	const 保留: number[][] = [];
	const 依赖: string[][] = [];
	for (const 分 of 拆分) {
		const 需启用 = new Set(
			分.map((j) => 候选[j].字根[0]).filter((名) => !必在小集合.has(名)),
		);
		// 只取首个可行项。若当前可行时前项一定可行，就删去当前项。
		if (依赖.some((前) => 前.every((名) => 需启用.has(名)))) continue;
		保留.push(分);
		// 此项无需额外字根，后续拆分不可能成为首个可行项。
		if (!需启用.size) break;
		依赖.push([...需启用]);
	}
	return 保留;
}

// 准包围只影响取码。上下结构直接以首部为外，三分结构在分部树中合取两端。
const 准包围上部 = new Set([
	0x00146, 0x00143, 0x00227, 0x00175, 0x017b7, 0x0832b, 0x0cf1c, 0x0e300,
	0x0e402, 0x0e500, 0x0e518, 0x0e60d, 0x0e704, 0x0ec0e, 0x1c209, 0x21104,
	0x2510c, 0x25b03, 0x2a107, 0x2a10e, 0x57106, 0x7674a, 0x8c118, 0x8c6af,
]);

// 已有的准包围外部按结构和两端匹配，复用其字形 ID。
const 准包围外部 = [0x403a3];

function 两端作外部(形: 复合体) {
	const [首, 中, 末] = 形.部分列表;
	if (形.结构描述字符 === "⿲")
		return (
			首.id === 末.id ||
			([0x08422, 0x08421].includes(首.id) && [0x08422, 0x08421].includes(末.id))
		);
	if (形.结构描述字符 === "⿳")
		return (
			(首.id === 0x1e22a &&
				末.id === 首.id &&
				[0x00339, 0x9a100].includes(中.id)) ||
			([0x00215, 0x00224].includes(首.id) && [0x00215, 0x00224].includes(末.id))
		);
	return false;
}

function 创建分部树(
	复合体集合: Map<number, 复合体>,
	取字形: (id: number) => 字形,
) {
	const 外部表 = new Map<number, 复合体>();
	const 取新ID = 创建字形ID分配器([...共享字形.keys(), ...复合体集合.keys()]);
	const 已有外部 = 准包围外部.map((id) => {
		const 外部 = 取字形(id);
		if (是部件(外部) || 外部.部分列表.length !== 2)
			throw Error("准包围外部须为二分复合体");
		return 外部;
	});
	for (const 形 of 复合体集合.values()) {
		const 结构 = 形.结构描述字符;
		if (结构 !== "⿲" && 结构 !== "⿳") continue;
		const 方向 = 结构 === "⿲" ? "⿰" : "⿱";
		const [首, , 末] = 形.部分列表;
		const 匹配 = 已有外部.find(
			(外部) =>
				外部.结构描述字符 === 方向 &&
				外部.部分列表[0].id === 首.id &&
				外部.部分列表[1].id === 末.id,
		);
		if (匹配) {
			外部表.set(形.id, 匹配);
		} else if (两端作外部(形)) {
			外部表.set(
				形.id,
				new 复合体(
					{
						type: "compound",
						id: 取新ID(),
						operator: 方向,
						references: [{ id: 首.id }, { id: 末.id }],
					},
					[首, 末],
				),
			);
		}
	}
	for (const 外部 of 外部表.values()) 复合体集合.set(外部.id, 外部);

	// 先按真实笔顺定位，再按操作数分组，嵌套结构也始终使用整字的原笔位。
	function 合并两端(树: 节点) {
		for (const 子 of 树.子项) 合并两端(子);
		const 外部 = 外部表.get(树.形.id);
		if (!外部) return;
		const [首, 中, 末] = 树.子项;
		if (
			树.子项.length !== 3 ||
			外部.部分列表.length !== 2 ||
			首.形.id !== 外部.部分列表[0].id ||
			末.形.id !== 外部.部分列表[1].id
		)
			throw Error("准包围外部与两端不匹配");
		树.子项 = [
			{ 形: 外部, 笔画: [...首.笔画, ...末.笔画], 子项: [首, 末] },
			中,
		];
	}
	const 分部树: 节点[] = [];
	for (const 形 of [...复合体集合.values()].sort((a, b) => a.id - b.id)) {
		const 树 = 定位笔画(形);
		合并两端(树);
		分部树.push(树);
	}
	return 分部树;
}

// 正部选择与余部跳取分类都按分部树判断，不能直接读取原字形的排版方向。
export function 取码结构({ 形, 子项 }: 节点) {
	if (是部件(形)) return undefined;
	if (形.结构描述字符 === "⿱" && 准包围上部.has(子项[0].形.id)) return "⿵";
	if (形.部分列表.length === 3 && 子项.length === 2) return "⿴";
	return 形.结构描述字符;
}

export function 判定正根位置(
	树: 节点,
	正部位: number,
	正根笔画: readonly number[],
): "取前" | "取后" | "其他" {
	if (树.子项[正部位].笔画.every((笔) => 笔 < 0 || 正根笔画.includes(笔))) {
		if (正部位 === 0) return "取前";
		if (正部位 === 树.子项.length - 1) return "取后";
	}
	return "其他";
}

function 分部取根(
	树: 节点,
	查根: (g: 字形) => string | undefined,
	优先: Set<number>,
): 冻结分部 {
	const { 形, 子项: 部分 } = 树;
	const 包围 = !/[⿰⿲⿱⿳]/.test(确保存在(取码结构(树), "缺少复合体结构"));
	const 首根 = 查根(部分[0].形);
	const 末根 = 查根(部分[部分.length - 1].形);
	let 取末 = 首根 === undefined && (末根 !== undefined || 包围);
	// 二分结构有后根时，意符优先反转一般规则选出的正部。
	if (!包围 && 部分.length === 2 && 末根 !== undefined && 优先.has(形.id))
		取末 = !取末;
	const 位置 = 取末 ? 部分.length - 1 : 0;
	const 正部 = 部分[位置];
	let 来源 = 正部;
	let 正根 = 取末 ? 末根 : 首根;
	while (正根 === undefined && !是部件(来源.形)) {
		来源 = 来源.子项[0];
		正根 = 查根(来源.形);
	}
	const 余部 = 部分.filter((_, i) => i !== 位置);
	const 余节点 = 余根来源(余部);
	const 余根 = 余节点.map((项) => ({
		部件: 项.形.id,
		数量: 余部.length === 1 && 是部件(余部[0].形) ? 2 : 1,
	}));
	return {
		树,
		正部位: 位置,
		来源,
		余部,
		余节点,
		分部: {
			id: 形.id,
			正部: 正部.形.id,
			正根: 正根 === undefined ? { 部件: 来源.形.id } : { 字根: 正根 },
			余部: 余部.map((g) => g.形.id),
			余根,
		},
	};
}

export type 余部拆分 = "顺序完整" | "顺序前缀" | "跳取左右" | "跳取其他";

function 首部件(节点: 节点): 节点 {
	let 当前 = 节点;
	while (!是部件(当前.形)) 当前 = 确保存在(当前.子项[0], "缺少首部件");
	return 当前;
}

export function 判定余部拆分(
	余部: readonly 节点[],
	余根: readonly { 笔画: readonly number[] }[],
	整字: 节点,
): 余部拆分 {
	const 结构 = 取码结构(余部.length === 1 ? 余部[0] : 整字);
	const 已取 = new Set(余根.flatMap((根) => 根.笔画));
	const 部件笔画: number[][] = [];
	function 收集部件(项: 节点) {
		if (是部件(项.形)) 部件笔画.push(项.笔画);
		else for (const 子 of 项.子项) 收集部件(子);
	}
	for (const 项 of 余部) 收集部件(项);

	// 按分部顺序检查。外框收笔写在内件之后时，仍属于前面的外部。
	let 前部有漏取 = false;
	for (const 笔画 of 部件笔画) {
		if (前部有漏取 && 笔画.some((笔) => 已取.has(笔)))
			return 结构 === "⿰" || 结构 === "⿲" ? "跳取左右" : "跳取其他";
		if (笔画.some((笔) => 笔 >= 0 && !已取.has(笔))) 前部有漏取 = true;
	}
	return 前部有漏取 ? "顺序前缀" : "顺序完整";
}

function 余根来源(余部: 节点[]): 节点[] {
	if (余部.length === 1)
		return 是部件(余部[0].形) ? 余部 : 余部[0].子项.slice(0, 2).map(首部件);
	return 余部.map(首部件);
}

export function 固定键域字根(
	输入: Pick<飞花输入, "roots">,
	域: "small" | "complement",
) {
	const 必有 = new Set<string>();
	for (const 根 of 输入.roots)
		if (根.domain === 域 && !根.optional) 必有.add(根.id);
	return 必有;
}

// 若每个同键分量都有公共声母，则给各成员安排该锚点即可达到非负成本的下界。
function 补集合必选成本摘要(输入: 飞花输入) {
	const 剩余 = 固定键域字根(输入, "complement");
	const 根表 = new Map(
		输入.roots.filter((r) => 剩余.has(r.id)).map((r) => [r.id, r]),
	);
	const 约束 = [...输入.same_key_groups, ...输入.same_zone_groups];
	for (const id of 剩余) {
		const 分量 = new Set([id]);
		剩余.delete(id);
		for (const r of 分量)
			for (const 组 of 约束) {
				if (组.includes(r)) for (const v of 组) if (剩余.delete(v)) 分量.add(v);
			}
		if (
			!根表
				.get(id)
				?.initials?.some((声) =>
					[...分量].every((r) => 根表.get(r)?.initials?.includes(声)),
				)
		)
			return "补集合必选根未能验证零成本";
	}
	return `补集合必选最低记忆成本 0（${根表.size} 个视觉根）`;
}

export type 冻结分部 = {
	树: 节点;
	正部位: number;
	来源: 节点;
	余部: 节点[];
	余节点: 节点[];
	分部: 分部;
};

function 创建融合(配置: 配置) {
	const 融合集合 = 获取融合字形集合({}, 配置.data);
	const 分析缓存 = new Map<number, 字形>();
	const 融合 = (形: 字形): 字形 => {
		const 已有 = 分析缓存.get(形.id);
		if (已有) return 已有;
		const 结果 = 是部件(形)
			? 形
			: 融合集合.has(形.id)
				? 按展开笔画取部件(形)
				: 形.替换分析部分(形.部分列表.map(融合));
		分析缓存.set(形.id, 结果);
		return 结果;
	};
	return { 融合集合, 融合 };
}

// 缓存仅在同一份共享字库和方案下复用，不缓存可编辑的归并决策。
export function 创建缓存(数据 = 共享数据) {
	const 字库 = 构建字库(方案, 共享字符, 数据);
	const { 融合集合, 融合 } = 创建融合(方案);
	const 取共享 = (id: number) => {
		const g = 字库.获取字形(id);
		return g && 融合(g);
	};
	const 词典 = 获取原始词典();
	const 声规则 = 确保存在(
		合并拼写运算(方案.algebra).get("声"),
		"缺少声母拼写运算",
	);
	const 声母表 = new Map<string, string>();
	const 取声母 = (音: string) => {
		const 已有 = 声母表.get(音);
		if (已有) return 已有;
		const 声 = 应用拼写运算(声规则, 音);
		if (声 === "0") return 声;
		if (!Object.hasOwn(默认声键, 声)) throw Error(`未知声母：${声}`);
		声母表.set(音, 声);
		return 声;
	};
	const 通用字形 = new Map<string, string[]>();
	const 通用字音 = new Map<string, Set<string>>();
	for (const [, { character, final_glyphs, tygf }] of 字库) {
		if (tygf === undefined) continue;
		const 名列 = final_glyphs.map(({ id }) => 根名(id));
		if (!名列.length) continue;
		通用字形.set(character.获取名称(), 名列);
		for (const r of 名列) 通用字音.set(r, new Set());
	}
	for (const { 词, 拼音 } of 词典) {
		const 名列 = 通用字形.get(词);
		const 音 = 拼音.length === 1 ? 拼音[0].trim() : "";
		if (名列 && 音) for (const r of 名列) 通用字音.get(r)?.add(音);
	}
	const GF读音 = readFileSync(
		new URL("../../hanzi-chai/data/gf0014.txt", import.meta.url),
		"utf8",
	)
		.replace(/\r?\n$/, "")
		.split(/\r?\n/);
	const 读音频数 = new Map<string, Map<string, number>>();
	const 字音 = new Map<string, Map<string, number>>();
	const 字集 = new Set<string>();
	for (const [, 项] of 字库)
		if (字集过滤查找表.minimal(项.character, 项) && 项.final_glyphs.length)
			字集.add(项.character.获取名称());
	const words: 飞花输入["words"] = [];
	for (const 条 of 词典) {
		const 字序列 = [...条.词];
		if (字序列.length >= 2 && 字序列.every((字) => 字集.has(字))) {
			if (条.拼音.length !== 字序列.length || 条.拼音.some((音) => !音.trim()))
				throw Error(`词中读音不完整：${条.词}`);
			const 声母 = 条.拼音.slice(0, 4).map(取声母);
			words.push({ word: 条.词, initials: 声母, frequency: 条.频率 });
		}
		if (字序列.length !== 1) continue;
		if (条.拼音.length !== 1 || !条.拼音[0].trim()) continue;
		const 音 = 条.拼音[0].trim();
		const 频数 = 读音频数.get(条.词) ?? new Map<string, number>();
		频数.set(音, (频数.get(音) ?? 0) + 条.频率);
		读音频数.set(条.词, 频数);
		const 声母 = 取声母(音);
		const 声母频数 = 字音.get(条.词) ?? new Map<string, number>();
		声母频数.set(声母, (声母频数.get(声母) ?? 0) + 条.频率);
		字音.set(条.词, 声母频数);
	}
	return {
		字库,
		融合集合,
		融合,
		取共享,
		取声母,
		读音频数,
		字音,
		words,
		通用字音,
		GF读音,
		签名: new Map<number, string>(),
		候选: new Map<string, ReturnType<typeof 穷举候选>>(),
	};
}

export function 准备飞花(
	字频: ReadonlyMap<string, number>,
	{
		缓存 = 创建缓存(),
		原文 = 读取配置(),
	}: {
		缓存?: ReturnType<typeof 创建缓存>;
		原文?: 配置原文;
	} = {},
) {
	const {
		字库,
		融合集合,
		融合,
		取共享,
		取声母,
		读音频数,
		字音,
		words,
		通用字音,
		GF读音,
	} = 缓存;
	const 归并组 = 读取归并记录(原文.归并);
	const 形托表 = 读取形托记录(原文.形托);
	const { 非字源强类, 字源强类, 记录 } = 读取形似归并(归并组);
	const 取字形 = (id: number): 字形 => {
		return 确保存在(取共享(id), `缺少字形：${根名(id)}`);
	};

	确保存在(方案.form, "缺少 form");
	const 分类器 = 合并分类器(方案.analysis?.classifier);
	const 基础笔画 = new Set(["1", "2", "3", "4", "5"]);
	const 签名 = (形: 字形): string => {
		const 表 = 缓存.签名;
		let v = 表.get(形.id);
		if (v === undefined) {
			const 件 = 按展开笔画取部件(形);
			v = 笔形签名(
				件,
				件.笔画列表.map((_, i) => i),
			);
			表.set(件.id, v);
		}
		return v;
	};

	// 同形部件统一至最小 ID 规范代表
	const 同形根 = new Map<string, string[]>();
	for (const 名 of new Set([
		...自洽完整正根集,
		...补集合必要正根,
		...独立正根,
		...核心基本字根集,
		...准核心字根集,
		...同笔主根,
		...非字源强类.flat(),
		...字源强类.flat(),
		...同形比对字根,
	])) {
		if (基础笔画.has(名)) continue;
		const 形 = 取字形(Number.parseInt(名.slice(3), 16));
		if (!是部件(形)) continue;
		const k = 签名(形);
		同形根.set(k, [...(同形根.get(k) ?? []), 名]);
	}
	const 认同 = new Map<string, string>();
	const 同形附形 = new Map<string, string>();
	for (const [k, 列表] of 同形根) {
		const 排序 = [...列表].sort();
		认同.set(k, 排序[0]);
		for (const 名 of 排序.slice(1)) 同形附形.set(名, 排序[0]);
	}

	const 规范根名 = (名: string) => 同形附形.get(名) ?? 名;
	const 通用正根 = [...自洽完整正根集].map(规范根名);
	const 完整正根 = new Set([
		...通用正根,
		...补集合必要正根.map(规范根名),
		...独立正根.map(规范根名),
	]);
	const 闭包 = (初: Iterable<string>) => {
		const s = new Set(初);
		for (let n = 0; n !== s.size; ) {
			n = s.size;
			for (const 组 of 非字源强类) {
				if (组.some((名) => s.has(名))) {
					for (const 名 of 组) s.add(名);
				}
			}
		}
		return s;
	};
	const 核心 = 闭包([...核心基本字根集].map(规范根名));
	const 小集合必要字根 = 闭包([...核心, ...准核心字根集]);
	const 通用必要字根 = 闭包([...通用正根, ...小集合必要字根]);
	const 必要字根 = 闭包([...通用必要字根, ...补集合必要正根]);
	const 查根 = (形: 字形, 启用: ReadonlySet<string>) => {
		if (是部件(形) && 形.笔画数() === 1)
			return String(分类器[形.笔画列表[0].feature]);
		const 名 = 是部件(形) ? 认同.get(签名(形)) : 根名(形.id);
		return 名 !== undefined && 启用.has(名) ? 名 : undefined;
	};

	const 字列表: 字输入[] = [];
	const 部件集合 = new Map<number, 部件>();
	const 复合体集合 = new Map<number, 复合体>();
	const 优先 = new Set<number>();
	for (const 字 of 意符优先字)
		for (const { id } of 确保存在(字库.校验字符(字), `意符优先字缺失：${字}`)
			.final_glyphs)
			优先.add(id);
	const 收集 = (形: 字形) => {
		if (是部件(形)) 部件集合.set(形.id, 形);
		else if (!复合体集合.has(形.id)) {
			复合体集合.set(形.id, 形);
			for (const 子 of 形.部分列表) 收集(子);
		}
	};
	for (const [, 记录] of 字库) {
		if (!字集过滤查找表.minimal(记录.character, 记录)) continue;
		for (const { id } of 记录.final_glyphs) {
			收集(取字形(id));
			字列表.push({ 字: 记录.character.获取名称(), 字形: id, 声母: [] });
		}
	}

	const 分部列表 = 创建分部树(复合体集合, 取字形);
	const 冻结 = new Map(
		分部列表.map((树) => [
			树.形.id,
			分部取根(树, (子) => 查根(子, 完整正根), 优先),
		]),
	);
	const 编码字形 = new Map<number, string[]>();
	for (const { 字形, 字 } of 字列表) {
		const 同形 = 编码字形.get(字形) ?? [];
		同形.push(字);
		编码字形.set(字形, 同形);
	}
	// 只有退化笔名逐笔相同才可能同形。命中时仍比较完整拓扑签名。
	const 复合体索引 = new Map<string, 字形[]>();
	for (const { 形 } of 分部列表) {
		const 键 = 笔名键(形.图形盒子.获取笔画列表());
		const 组 = 复合体索引.get(键) ?? [];
		组.push(形);
		复合体索引.set(键, 组);
	}
	// 同一 minimal 成字可能另有同形 ID ，按整件签名过滤。
	// 只限制可选根，扩展拆分的成字读音正根仍单独枚举。
	const 成字部件签名 = new Set(
		[...部件集合.values()].filter((件) => 编码字形.has(件.id)).map(签名),
	);
	const 保留候选 = (项: { 笔画: number[]; 签名: string; 笔名: string }) =>
		项.笔画.length === 1 ||
		必要字根.has(认同.get(项.签名) ?? "") ||
		(!成字部件签名.has(项.签名) &&
			!复合体索引.get(项.笔名)?.some((形) => 签名(形) === 项.签名));
	const 部件列表 = [...部件集合.values()].sort((a, b) => a.id - b.id);
	const 单元记录 = 读取单元记录(原文.单元);
	const 取候选 = (件: 部件, 单元: 单元[], 位置: "正根" | number[] = []) => {
		const 键 = JSON.stringify([件.id, 单元, 位置]);
		let 候选 = 缓存.候选.get(键);
		if (!候选) {
			候选 = 穷举候选(件, 单元, 位置);
			缓存.候选.set(键, 候选);
		}
		return 候选;
	};
	const 取根字形 = (名: string) => 取字形(Number.parseInt(名.slice(3), 16));
	const 同笔集合 = 闭包(同笔主根);
	const 键域表 = new Map<string, 根["落键"]>();
	for (const 名 of 必要字根) {
		const 主根 = 同形附形.get(名) ?? 名;
		键域表.set(
			名,
			小集合必要字根.has(主根) || 同笔集合.has(主根)
				? "小集合"
				: 通用必要字根.has(名) && 是部件(取根字形(主根))
					? "全集合"
					: "补集合",
		);
	}
	// 非字源强归并要求跨区同键：若同组存在必落补集合的必要根，则整组必落补集合。
	for (let 变 = true; 变; ) {
		变 = false;
		for (const 组 of 非字源强类) {
			const 必组 = 组.filter((名) => 必要字根.has(名));
			const 有小 = 必组.some((名) => 键域表.get(名) === "小集合");
			const 有补 = 必组.some((名) => 键域表.get(名) === "补集合");
			if (有小 && 有补)
				throw Error(
					`强归并组键域冲突（同时含必落小集合与必落补集合根）：${组.join("、")}`,
				);
			if (有补) {
				for (const 名 of 必组) {
					if (键域表.get(名) !== "补集合") {
						键域表.set(名, "补集合");
						变 = true;
					}
				}
			}
		}
	}
	// 已有根优先。同一笔形按已有根取键时，不再另列借音取法。
	const 根号 = (名: string) => 名.replace(/^字形-/, "");
	const 扩展根认同 = new Map<string, 扩展正根[]>();
	for (const 名 of new Set([...必要字根, ...独立正根])) {
		if (键域表.get(名) === "小集合") continue;
		const k = 签名(取根字形(名));
		const 同形 = 扩展根认同.get(k) ?? [];
		同形.push({ 正根: 根号(名) });
		扩展根认同.set(k, 同形);
	}
	const 登记借音 = (形: 字形) => {
		const 成字 = 编码字形.get(形.id);
		if (!成字 || 查根(形, 必要字根)) return;
		const k = 签名(形);
		const 同形 = 扩展根认同.get(k) ?? [];
		if (同形.some((项) => !项.借音)) return;
		for (const 字 of 成字) {
			const 频数 = 确保存在(读音频数.get(字), `成字正根缺少读音：${字}`);
			const [拼音] = [...频数].sort(
				([甲音, 甲频], [乙音, 乙频]) =>
					乙频 - 甲频 || Number(甲音 > 乙音) - Number(甲音 < 乙音),
			)[0];
			同形.push({
				正根: `成字-${格式化字形ID(形.id)}-${字}`,
				借音: { 拼音, 声母: 取声母(拼音) },
			});
		}
		扩展根认同.set(k, 同形);
	};
	for (const 件 of 部件列表) 登记借音(件);
	// 复合体只对合格正根命中的笔名序列计算完整签名，每组最多查一次。
	const 已查笔名 = new Set<string>();
	const 正根可用 = (
		件: 部件,
		首: ReturnType<typeof 穷举候选>[number],
		必要根笔位: number[][],
	) => {
		if (首.笔画.length === 件.笔画数()) return false;
		if (首.笔画[0] !== 0 && 首.笔画.at(-1) !== 件.笔画数() - 1) return false;
		// 如「共」已有「廿」，不再取其中的「艹」为正根。
		if (
			必要根笔位.some(
				(笔位) =>
					笔位.length > 首.笔画.length &&
					首.笔画.every((p) => 笔位.includes(p)),
			)
		)
			return false;
		if (!已查笔名.has(首.笔名)) {
			已查笔名.add(首.笔名);
			for (const 形 of 复合体索引.get(首.笔名) ?? []) 登记借音(形);
		}
		return 扩展根认同.has(首.签名);
	};
	const 基本根名 = (件: 部件, 笔画: number[], 签名: string) =>
		笔画.length === 1
			? String(分类器[件.笔画列表[笔画[0]].feature])
			: 认同.get(签名);

	// 强归并的键域已经沿闭包传播。只有必选且只能落在小集合的根才能免拆。
	const 必在小集合 = new Set(基础笔画);
	for (const [名, 域] of 键域表) if (域 === "小集合") 必在小集合.add(名);
	const 所需签名 = new Set<string>();
	// 可选根在剪枝后才分配 ID，先用笔形签名屏蔽这两个宿主的基本拆法。
	const 屏蔽签名 = new Set([0x0036a, 0x00376].map((id) => 签名(取字形(id))));
	const 编排候选 = (
		件: 部件,
		各项: { 笔画: number[]; 签名: string }[],
		已取: number[],
	) => {
		let 笔数 = 0;
		const 笔序 = 件.笔画列表.map((_, i) => (已取.includes(i) ? 0 : ++笔数));
		const 字根候选 = 各项.map(({ 笔画, 签名: k }) => ({
			笔画: 笔画.map((i) => 笔序[i]),
			字根: [基本根名(件, 笔画, k) ?? k],
		}));
		return { 笔数, 字根候选 };
	};
	const 所有候选 = 部件列表.map((件) => {
		const 单元 = 单元记录.get(件.id) ?? [];
		const 整根 = 查根(件, 必在小集合);
		// 准核心整件也须通过核心覆盖检查。单元本身都是合法核心根时，余笔用单笔即可。
		const 免枚举 =
			整根 &&
			(核心.has(整根) ||
				单元.every(({ strokes }) => {
					const 笔画 = strokes.map((p) => p - 1).sort((a, b) => a - b);
					return 核心.has(认同.get(笔形签名(件, 笔画)) ?? "");
				}));
		const 候选 = 免枚举
			? [{ 笔画: 件.笔画列表.map((_, i) => i), 签名: 签名(件) }]
			: 取候选(件, 单元).filter(保留候选);
		// 去掉正根后按余笔重新编号，跳笔优先级也只看余笔。展示仍用原笔位。
		const 筛选拆分 = (各项: typeof 候选, 已取: number[] = []) => {
			const { 笔数, 字根候选 } = 编排候选(件, 各项, 已取);
			let 全部 = 合法拆分(笔数, 字根候选);
			if (!已取.length) {
				if (件.id === 0x00464 || 件.id === 0x00547)
					全部 = 全部.filter(
						(分) => !分.some((i) => 屏蔽签名.has(各项[i].签名)),
					);
				if (!全部.some((分) => 分.every((i) => 核心.has(字根候选[i].字根[0]))))
					throw Error(`核心基本字根无法覆盖部件：${根名(件.id)}`);
			}
			const 保留 = 剪枝拆分(字根候选, 全部, 必在小集合);
			for (const 分 of 保留) for (const i of 分) 所需签名.add(各项[i].签名);
			return 保留;
		};
		const 拆分 = 免枚举 ? [[0]] : 筛选拆分(候选);

		const 扩展取法 = [];
		if (!整根 && 编码字形.has(件.id)) {
			const 必要根笔位 = 候选
				.filter(({ 签名 }) => 必在小集合.has(认同.get(签名) ?? ""))
				.map(({ 笔画 }) => 笔画);
			for (const 首 of 取候选(件, 单元, "正根")) {
				if (!正根可用(件, 首, 必要根笔位)) continue;
				const 余笔位 = 取候选(件, 单元, 首.笔画).filter(保留候选);
				扩展取法.push({ 首, 余笔位, 余拆: 筛选拆分(余笔位, 首.笔画) });
			}
		}
		return { 件, 候选, 单元, 拆分, 扩展取法 };
	});
	const 认同类 = new Map<
		string,
		{ 件: 部件; 笔画: number[]; 已有: number[]; 来源: Set<number> }
	>();
	const 登记认同类 = (件: 部件, 项: { 笔画: number[]; 签名: string }) => {
		if (项.笔画.length <= 1 || !所需签名.has(项.签名)) return;
		const 类 = 认同类.get(项.签名);
		if (!类) {
			认同类.set(项.签名, {
				件,
				笔画: 项.笔画,
				已有: [],
				来源: new Set([件.id]),
			});
			return;
		}
		类.来源.add(件.id);
		if (!共享字形.has(类.件.id) && 共享字形.has(件.id)) {
			类.件 = 件;
			类.笔画 = 项.笔画;
		}
	};
	for (const { 件, 候选, 扩展取法 } of 所有候选) {
		for (const 项 of 候选) 登记认同类(件, 项);
		for (const { 余笔位 } of 扩展取法)
			for (const 项 of 余笔位) 登记认同类(件, 项);
	}
	for (const [id, 原形] of 字库.字形迭代器()) {
		const 形 = 是部件(原形) || 融合集合.has(id) ? 融合(原形) : undefined;
		if (形 && 是部件(形)) 认同类.get(签名(形))?.已有.push(id);
	}
	for (const [k, 类] of 认同类) {
		if (!认同.has(k) && 类.已有.length) 认同.set(k, 根名(Math.min(...类.已有)));
	}

	const 备选 = new Set<string>();
	for (const k of 认同类.keys()) {
		const 名 = 认同.get(k);
		if (!名 || 必要字根.has(名)) continue;
		备选.add(名);
	}

	const 可用字根 = new Set([...必要字根, ...备选]);
	const 可落小集合 = new Set(基础笔画);
	for (const 名 of 可用字根)
		if (键域表.get(名) !== "补集合") 可落小集合.add(名);
	const 取自身读音 = (名: string) => {
		const id = Number.parseInt(名.slice(3), 16);
		let 读音 = 通用字音.get(名);
		const gf = GF0014映射.get(id);
		if (!读音 && gf !== undefined)
			读音 = new Set(
				GF读音[gf - 1]
					.split("\t")
					.flatMap((c) => c.trim().split(/\s+/))
					.filter(Boolean),
			);
		const 补音 = 补充读音.get(id);
		return 补音 ? [...(读音 ?? []), 补音] : [...(读音 ?? [])];
	};
	// 先还原 iou、uei、uen 和 ü（v），再略去元音前的介母。in、ün 等保留首元音。
	const 取主元音 = (音: string) => {
		const 韵 = 应用拼写运算(
			拼写运算查找表.韵母,
			音.replaceAll("ü", "v").replaceAll("u:", "v"),
		);
		return 韵.replace(/^[iuv](?=[aoeêiuv])/u, "").at(0);
	};
	const 字根 = new Map<string, 根>();
	for (const 名 of 基础笔画)
		字根.set(名, {
			名称: 名,
			落键: "小集合",
			核心: true,
			备选: false,
		});
	const 启用空间 = new Set([...必要字根, ...基础笔画]);
	for (const 名 of 备选) if (可落小集合.has(名)) 启用空间.add(名);
	for (const 名 of 启用空间) {
		if (基础笔画.has(名)) continue;
		const 落键 = 键域表.get(名) ?? "小集合";
		字根.set(名, {
			名称: 名,
			落键,
			核心: 核心.has(名),
			...(准核心字根集.has(名) ? { 准核心: true } : {}),
			备选: !必要字根.has(名),
		});
	}

	const 扩展规则 = 读取扩展规则(原文.扩展规则);
	const { 禁用候选, 禁用取法 } = 扩展规则;
	// 已认同为正式字根后再禁用，避免同形候选被当成未收录字根重新加入。
	const 禁用根 = new Map<string, 根>();
	for (const id of 禁用候选) {
		const 名 = `字形-${id}`;
		const 项 = 字根.get(名);
		if (!项?.备选) continue;
		可落小集合.delete(名);
		字根.delete(名);
		禁用根.set(id, 项);
	}
	for (const 字 of 字列表)
		字.声母 = [
			...确保存在(字音.get(字.字), `字缺少读音：${字.字}`).keys(),
		].sort();
	// 提前按字频降序（同频保原序）冻结，保证 chars 与展示字列表顺序一致。
	字列表.sort((甲, 乙) => (字频.get(乙.字) ?? 0) - (字频.get(甲.字) ?? 0));
	// 仅冻结实际拆分用到的候选。只在扩展余笔中出现的笔位由登记余根补回。
	const 部件输入列表: 部件输入[] = 所有候选.map(({ 件, 候选, 单元, 拆分 }) => {
		const 可用 = 拆分.filter((分) =>
			分.every((i) => {
				const 项 = 候选[i];
				const 名 = 基本根名(件, 项.笔画, 项.签名);
				return 名 !== undefined && 可落小集合.has(名);
			}),
		);
		const 用到 = new Set(可用.flat());
		const 映射 = new Map<number, number>();
		const 精简: 候选[] = [];
		for (const [i, 项] of 候选.entries()) {
			if (!用到.has(i)) continue;
			映射.set(i, 精简.length);
			精简.push({
				笔画: 项.笔画.map((p) => p + 1),
				字根: [确保存在(基本根名(件, 项.笔画, 项.签名), "缺少认同")],
			});
		}
		return {
			id: 件.id,
			单元,
			候选: 精简,
			拆分: 可用.map((分) => 分.map((i) => 确保存在(映射.get(i), "映射缺失"))),
		};
	});

	function 枚举扩展拆分(
		序号: number,
		件: 部件输入,
	): 扩展拆法展示[] | undefined {
		const { 件: 形, 扩展取法 } = 所有候选[序号];
		if (!扩展取法.length) return undefined;
		const 拆法: 扩展拆法展示[] = [];
		// 余根仍按原笔位共享选根。仅在取走正根后才合法的候选不参与基本拆分。
		const 候选索引 = new Map(件.候选.map((项, i) => [项.笔画.join(","), i]));
		const 登记余根 = (项: 候选) => {
			const 键 = 项.笔画.join(",");
			const 已有 = 候选索引.get(键);
			if (已有 !== undefined) return 已有;
			const 新增 = 件.候选.length;
			件.候选.push(项);
			候选索引.set(键, 新增);
			return 新增;
		};
		for (const { 首, 余笔位, 余拆 } of 扩展取法) {
			const 正根 = 扩展根认同.get(首.签名);
			if (!正根) continue;
			const 已取 = 首.笔画.map((p) => p + 1);
			const 余候选 = 余笔位.map((项) => {
				const 名 = 基本根名(形, 项.笔画, 项.签名);
				if (!名 || !可落小集合.has(名)) return undefined;
				return { 笔画: 项.笔画.map((p) => p + 1), 字根: [名] };
			});
			for (const 分 of 余拆) {
				if (!分.every((i) => 余候选[i])) continue;
				const 余 = 分.map((i) => 登记余根(确保存在(余候选[i], "缺少余根")));
				for (const 根 of 正根) 拆法.push({ ...根, 正根笔画: 已取, 余根: 余 });
			}
		}
		return 拆法.length ? 拆法 : undefined;
	}

	const 原始扩展表 = 部件输入列表.map((件, i) => 枚举扩展拆分(i, 件));
	// 禁用某根可能让同一拆分的其他备选根也失去所有用途。保留登记供恢复。
	const 使用字根 = new Set(
		部件输入列表.flatMap((件) => 件.候选.flatMap((项) => 项.字根)),
	);
	for (const 名 of 备选) if (!使用字根.has(名)) 字根.delete(名);

	// 预处理期直接完成 fold 视觉折叠：每组第二个及之后的成员统一替换为首个主要根。
	const 折叠父 = new Map<string, string>();
	const 找折叠根 = (名: string): string => {
		let 根 = 名;
		while (折叠父.has(根) && 折叠父.get(根) !== 根)
			根 = 折叠父.get(根) as string;
		let 游 = 名;
		while (折叠父.has(游) && 折叠父.get(游) !== 根) {
			const 下 = 折叠父.get(游) as string;
			折叠父.set(游, 根);
			游 = 下;
		}
		return 根;
	};
	for (const { 成员, 折叠 } of 记录) {
		if (!折叠) continue;
		const 有效 = 成员.filter((名) => 字根.has(名));
		if (有效.length < 2) continue;
		const 主 = 找折叠根(有效[0]);
		for (let i = 1; i < 有效.length; i++) {
			const 附 = 找折叠根(有效[i]);
			if (附 !== 主) 折叠父.set(附, 主);
		}
	}
	const 折叠映射表 = new Map<string, string>();
	const 折叠成员表 = new Map<string, string[]>();
	for (const 名 of 字根.keys()) {
		const 主 = 找折叠根(名);
		if (主 !== 名) {
			const 主根 = 确保存在(字根.get(主), 主);
			const 附根 = 确保存在(字根.get(名), 名);
			if (
				主根.落键 !== 附根.落键 ||
				主根.备选 !== 附根.备选 ||
				同笔集合.has(主) !== 同笔集合.has(名) ||
				基础笔画.has(主) ||
				基础笔画.has(名)
			)
				throw Error(`视觉折叠组成员属性不一致：${主} / ${名}`);
			折叠映射表.set(名, 主);
		}
		const 列 = 折叠成员表.get(主) ?? [];
		列.push(名);
		折叠成员表.set(主, 列);
	}
	const 折叠主名 = (名: string) => 折叠映射表.get(名) ?? 名;
	const 折叠主号 = (id: string) =>
		根号(折叠主名(id.length === 1 ? id : `字形-${id}`));

	const 正根标识 = (id: number, 正根: string, 笔画: number[]) =>
		取法标识(正根规则(格式化字形ID(id), 正根, 笔画));
	// 保留用户登记，暂时跳过依赖禁用根的末首拆分。
	const 启用末首 = new Map(
		[...扩展规则.启用末首].filter(
			([, 项]) => !项.split.some((根) => 禁用根.has(根.root)),
		),
	);
	const 末首部件 = new Set([...启用末首.values()].map((项) => 项.id));
	const 正根分组 = new Map<string, string[]>();
	const 求解扩展表: (求解扩展拆分[] | undefined)[] = 部件输入列表.map(
		(件, i) => {
			const 原始 = 原始扩展表[i];
			if (!原始) return undefined;
			const 求解列表: 求解扩展拆分[] = [];
			const 展示列表: 扩展拆法展示[] = [];
			const 已见 = new Map<string, number>();
			const 取法下标 = new Map<string, number[]>();
			const 正根集 = new Set<string>();
			for (const 项 of 原始) {
				// 在求解项去重前按原笔位禁用，避免误删同声母或折叠后等价的其他取法。
				const 标识 = 正根标识(件.id, 项.正根, 项.正根笔画);
				const 禁用 = 禁用取法.has(标识);
				if (禁用) continue;
				// 一致性按原正根判断，须在借音、折叠和求解项去重前收集。
				正根集.add(项.正根);
				const rest = 项.余根.map((h) => 折叠主号(根号(件.候选[h].字根[0])));
				const 求解项: 求解扩展拆分 = 项.借音
					? { initial: 项.借音.声母, rest }
					: { root: 折叠主号(项.正根), rest };
				// 同声母或折叠同根不代表取走了相同的笔画。仅同一取法内的余拆互斥。
				const 前项 = 取法下标.get(标识) ?? [];
				if (前项.length) 求解项.preferred = [...前项];
				const 签 = JSON.stringify(求解项);
				const 已有 = 已见.get(签);
				前项.push(已有 ?? 求解列表.length);
				取法下标.set(标识, 前项);
				if (已有 !== undefined) continue;
				已见.set(签, 求解列表.length);
				求解列表.push(求解项);
				展示列表.push(项);
			}
			if (正根集.size === 1 && !末首部件.has(格式化字形ID(件.id))) {
				const [正根] = 正根集;
				const 组 = 正根分组.get(正根) ?? [];
				组.push(格式化字形ID(件.id));
				正根分组.set(正根, 组);
			}
			件.扩展拆法 = 展示列表;
			return 求解列表.length ? 求解列表 : undefined;
		},
	);

	// 组装求解输入（全英文字段，声明式精简结构，fold 已折叠到主根）
	const 键域映射: Record<keyof typeof 键域, 英文键域> = {
		小集合: "small",
		补集合: "complement",
		全集合: "full",
	};
	// 按折叠主根收集成字读音，供声母和韵母音托使用。
	const 主根成字 = new Map<string, 字输入[]>();
	for (const 字 of 字列表) {
		const 名 = 根名(字.字形);
		if (!字根.has(名)) continue;
		const 主 = 折叠主名(名);
		const 列 = 主根成字.get(主) ?? [];
		列.push(字);
		主根成字.set(主, 列);
	}
	// 在拆分、归并和成字统计完成后补入独立正根，已有的通用根沿用原安排。
	const 通用根名 = new Set(字根.keys());
	for (const 名 of 独立正根) {
		if (字根.has(名)) continue;
		字根.set(名, {
			名称: 名,
			落键: "补集合",
			核心: false,
			备选: false,
		});
	}
	const 求解字根列表: 求解字根[] = [];
	const 求解字根表 = new Map<string, 求解字根>();
	// 同笔键域沿强归并传播，免计资格只按「同笔重复」本组成员确定。
	const 同笔免计根 = new Set(
		记录
			.filter((组) => 组.原因 === "同笔重复")
			.flatMap((组) => 组.成员.map(折叠主名)),
	);
	for (const 根 of 字根.values()) {
		if (折叠映射表.has(根.名称)) continue;
		const id = 根号(根.名称);
		const domain = 键域映射[根.落键];
		const 取形托键 = (允许池: string) => {
			const 成员列 = 折叠成员表.get(根.名称) ?? [根.名称];
			const 命中 = new Set<string>();
			for (const 名 of 成员列) {
				for (const k of 形托表[根号(名)] ?? []) {
					if (允许池.includes(k)) 命中.add(k);
				}
			}
			return [...命中].sort((a, b) => 全集合.indexOf(a) - 全集合.indexOf(b));
		};
		if (基础笔画.has(根.名称)) {
			const fixed_key = 初始映射[根.名称];
			if (typeof fixed_key !== "string") throw Error(`单笔缺少固定键：${id}`);
			const shape_keys = 取形托键(fixed_key);
			const 项: 求解字根 = {
				id,
				domain,
				fixed_key,
				small_memory_free: true,
				...(shape_keys.length ? { shape_keys } : {}),
			};
			求解字根列表.push(项);
			求解字根表.set(id, 项);
			continue;
		}
		const 允许池 = 同笔集合.has(根.名称) ? 同笔键 : 键域[根.落键];
		const shape_keys = 取形托键(允许池);
		const 成字列 = 主根成字.get(根.名称) ?? [];
		const 韵母集 = new Set(
			成字列.flatMap(({ 字 }) =>
				[...确保存在(读音频数.get(字), 字).keys()].map(取主元音),
			),
		);
		// 视觉折叠后按本根取音，强归并只约束键位。
		let initials: string[] = [];
		if (domain === "full" || domain === "complement") {
			const 声母 = 成字列.length
				? 成字列.flatMap((字) => 字.声母)
				: 取自身读音(根.名称).map(取声母);
			initials = [...new Set(声母)].sort();
		}
		const finals = [..."aoeiuv"].filter(
			(k) => 允许池.includes(k) && 韵母集.has(k),
		);
		const 项: 求解字根 = {
			id,
			domain,
			...(同笔免计根.has(根.名称) ? { small_memory_free: true } : {}),
			...(根.备选 ? { optional: true as const } : {}),
			...(initials.length ? { initials } : {}),
			...(finals.length ? { finals } : {}),
			...(shape_keys.length ? { shape_keys } : {}),
		};
		求解字根列表.push(项);
		求解字根表.set(id, 项);
	}

	const 去重根组 = (来源组: readonly { 成员: string[] }[]) => {
		const 结果: string[][] = [];
		const 已见 = new Set<string>();
		for (const { 成员 } of 来源组) {
			const 折叠后 = [
				...new Set(
					成员.filter((名) => 通用根名.has(名)).map((名) => 根号(折叠主名(名))),
				),
			].sort();
			if (折叠后.length < 2) continue;
			const 签 = 折叠后.join(",");
			if (已见.has(签)) continue;
			已见.add(签);
			结果.push(折叠后);
		}
		return 结果;
	};
	const same_key_groups = 去重根组(
		记录.filter((项) => 项.强 && 项.原因 !== "字源" && !项.折叠),
	);
	const same_zone_groups = 去重根组(
		记录.filter((项) => 项.强 && 项.原因 === "字源"),
	);
	const 边表 = new Map<string, [string, string]>();
	for (const 组 of 去重根组(记录.filter((项) => !项.折叠))) {
		for (const [i, a] of 组.entries())
			for (const b of 组.slice(i + 1)) 边表.set([a, b].join(","), [a, b]);
	}

	const 部件编号 = new Set(部件输入列表.map((件) => 件.id));
	const 输入必在小集合 = 固定键域字根({ roots: 求解字根列表 }, "small");
	const 可用末首 = new Map<
		string,
		{ 规则: 末首规则; 序: number; 末根: number }
	>();
	const components: 求解部件[] = 部件输入列表.map((件, i) => {
		const id = 格式化字形ID(件.id);
		const extended_splits = 求解扩展表[i] ?? [];
		for (const h of 件.候选) {
			if (h.字根.length !== 1)
				throw Error(
					`候选应对应唯一字根：${格式化字形ID(件.id)} / ${h.笔画.join(",")}`,
				);
		}
		const splits = 件.拆分.map((分) =>
			分.map((h) => 折叠主号(根号(件.候选[h].字根[0]))),
		);
		if (编码字形.has(件.id)) {
			// 基本根按起笔排序，覆盖末笔的根未必排在最后。
			const 笔数 = 部件列表[i].笔画数();
			const last_first = splits.map<number | null>(() => null);
			for (const [序, 分] of 件.拆分.entries()) {
				const 根 = 分.map((h) => 件.候选[h]);
				const 末根 = 根.findIndex((h) => h.笔画.includes(笔数));
				if (末根 <= 0 || splits[序][末根] === splits[序][0]) continue;
				// 外层已列出的扩展字根取法（含禁用项）不再作为末首候选。
				const 末 = 根[末根];
				if (
					原始扩展表[i]?.some(
						(项) =>
							!项.借音 &&
							项.正根 === 根号(末.字根[0]) &&
							isDeepStrictEqual(项.正根笔画, 末.笔画),
					)
				)
					continue;
				// 用完整拆分而非下标保存，避免增删候选后把开关移到另一种拆法。
				const 规则 = {
					id,
					split: 根.map((h) => ({ root: 根号(h.字根[0]), strokes: h.笔画 })),
				};
				const 标识 = 取法标识(规则);
				可用末首.set(标识, { 规则, 序, 末根 });
				const 启用 = 启用末首.has(标识);
				if (启用) last_first[序] = 末根;
			}
			if (last_first.some((k) => k !== null))
				extended_splits.push({ last_first });
		}
		return {
			id,
			...(extended_splits.length ? { extended_splits } : {}),
			splits,
		};
	});
	for (const 标识 of 启用末首.keys())
		if (!可用末首.has(标识))
			throw Error(`末首取法不适用或基本拆分已改变：${标识}`);
	const 输入: 飞花输入 = {
		roots: 求解字根列表,
		same_stroke_roots: [
			折叠主号(根号(同笔主根[0])),
			折叠主号(根号(同笔主根[1])),
			折叠主号(根号(同笔主根[2])),
		],
		same_key_groups,
		same_zone_groups,
		memory_edges: [...边表.values()],
		components,
		extended_constraints: [...正根分组.values()].filter((组) => 组.length > 1),
		chars: 字列表.map((字) => {
			const 声母频数 = 确保存在(字音.get(字.字), `字缺少读音：${字.字}`);
			const 字形名 = 根名(字.字形);
			const 直取主根 = 通用根名.has(字形名)
				? 根号(折叠主名(字形名))
				: undefined;
			const 根项 =
				直取主根 !== undefined ? 求解字根表.get(直取主根) : undefined;
			const 可直取 =
				根项 !== undefined &&
				(根项.domain === "complement" || 根项.domain === "full");
			const 基础 = {
				char: 字.字,
				initials: 字.声母,
				...(字.声母.length > 1
					? {
							initial_counts: 字.声母.map((声) =>
								确保存在(声母频数.get(声), `缺少字音频数：${字.字} ${声}`),
							),
						}
					: {}),
				frequency: 字频.get(字.字) ?? 0,
				...(可直取 ? { root: 根项.id } : {}),
			};
			if (部件编号.has(字.字形))
				return { ...基础, whole: 格式化字形ID(字.字形) };
			const { 分部: 形 } = 确保存在(
				冻结.get(字.字形),
				`缺少冻结分部：${字.字}`,
			);
			const sources: 求解来源[] = [
				"字根" in 形.正根
					? { root: 折叠主号(根号(形.正根.字根)) }
					: { component: 格式化字形ID(形.正根.部件), index: 0 },
			];
			for (const req of 形.余根)
				for (let off = 0; off < req.数量; off++)
					sources.push({ component: 格式化字形ID(req.部件), index: off });
			return { ...基础, sources };
		}),
		words,
	};

	const 弱字根 = 统计弱字根(输入);
	for (const 根 of 输入.roots) {
		if (弱字根.has(根.id)) 根.weak = true;
	}
	const 展示: 飞花展示数据 = {
		配置: structuredClone(方案),
		读音频数,
		同笔主根: [...同笔主根],
		折叠映射: Object.fromEntries(折叠映射表),
		折叠成员: Object.fromEntries(折叠成员表),
		部件: 部件输入列表,
		字: 字列表,
	};

	const 字根统计 = {
		视觉根数: 输入必在小集合.size,
		总必选根数: 求解字根列表.filter((r) => !r.optional).length,
		根数上限: TOTAL_ROOT_LIMIT,
		补集合摘要: 补集合必选成本摘要(输入),
	};
	校验局部一致性(部件输入列表, 部件列表, 输入, 输入必在小集合);
	return {
		输入,
		展示,
		字库,
		冻结,
		取形: (id: number) => 部件集合.get(id) ?? 复合体集合.get(id) ?? 取字形(id),
		取字根笔画: (id: number) => 取字形(id).图形盒子.获取笔画列表(),
		同笔根号: new Set([...同笔集合].map(根号)),
		字根统计,
		记录,
		字根,
		部件列表,
		分部列表,
		取字形,
		分类器,
		禁用根,
		根号,
		字列表,
		输入必在小集合,
		认同,
		签名,
		折叠映射表,
		认同类,
		求解字根表,
		弱字根,
		取根字形,
		归并组,
		形托表,
		扩展规则,
		可用末首,
		原始扩展表,
		正根标识,
		融合材料: {
			必在小集合,
			基础笔画,
			必要字根,
			编码字形,
			复合体索引,
			查根,
			完整正根,
			单元记录,
			基本根名,
			编排候选,
			核心,
			正根可用,
			扩展根认同,
			禁用取法,
		},
	};
}

function 重建飞花输入(目标: 飞花输入) {
	const 字频 = new Map(
		目标.chars.map(({ char, frequency }) => [char, frequency]),
	);
	const 结果 = 准备飞花(字频);
	if (!isDeepStrictEqual(结果.输入, 目标))
		throw Error("input.json 与当前方案配置不一致，请重新预处理");
	return {
		...结果.展示,
		字库: 结果.字库,
		取形: 结果.取形,
		冻结: 结果.冻结,
	};
}

// 先校验配置版本，等相关文件写完再原子替换输入。
export function 保存输入(
	输入: 飞花输入,
	原文: 配置原文,
	提交 = (发布: () => void) => 发布(),
) {
	mkdirSync(输出目录, { recursive: true });
	const 临时 = `${默认输入}.${process.pid}.tmp`;
	const 锁 = new URL("../common/rules.lock", import.meta.url);
	mkdirSync(锁);
	try {
		writeFileSync(临时, JSON.stringify(输入), { flag: "wx" });
		if (!isDeepStrictEqual(读取配置(), 原文))
			throw Error("配置已变更，请重新生成输入");
		提交(() => renameSync(临时, 默认输入));
	} finally {
		rmSync(临时, { force: true });
		rmdirSync(锁);
	}
}

export async function 初始化飞花() {
	const 下载 = 下载字频();
	const 缓存 = 创建缓存();
	return { 字频: await 下载, 缓存 };
}

// 根据解重建字根映射和码表
const 编号转根名 = (id: string) => (id.length === 1 ? id : `字形-${id}`);

export function 生成码表行(
	data: ReturnType<typeof loadData>,
	全码: string[],
	简长: Uint8Array,
) {
	return data.字.map(({ 字序号, 声母 }, i) => ({
		字: data.输入.chars[字序号].char,
		声母,
		全码: 全码[i],
		简码: 简长[i] ? 全码[i].slice(0, 简长[i]) : undefined,
	}));
}

export function 准备导出(
	解: unknown,
	评分数据: ReturnType<typeof loadData>,
	分配 = 计算最优简码,
) {
	const 方案 = 准备编码(解, 评分数据);
	const { 全码 } = 方案;
	const 简长 = 分配(评分数据, 全码);
	const analysis = { ...方案, ...计算指标(评分数据, 方案, 简长) };
	const 超限 = 预算错误(analysis);
	if (超限) throw Error(超限);
	// 从当前方案配置重建展示元数据（字形笔画、分部、词典等），并核对与 input.json 一致。
	const 输入 = 重建飞花输入(评分数据.输入);
	const 配置 = 输入.配置;
	const 导出表 = 确保存在(配置.form, "缺少 form");
	const 导出映射 = 导出表.mapping as Record<string, unknown>;
	for (const [声, 键] of Object.entries(analysis.声键))
		导出映射[`声-${声}`] = 键;
	for (const { id } of 评分数据.输入.roots) {
		const 键 = analysis.键[id],
			名 = 编号转根名(id);
		if (!键) delete 导出映射[名];
		else
			导出映射[名] = analysis.锚点.has(id)
				? { element: `声-${analysis.解.assignments[id].slice(1)}` }
				: 键;
	}
	for (const [附名, 主名] of Object.entries(输入.折叠映射)) {
		if (Object.hasOwn(导出映射, 主名)) 导出映射[附名] = 导出映射[主名];
		else delete 导出映射[附名];
	}
	const 直取字形 = new Map<number, string>();
	for (const [i, { root }] of 评分数据.输入.chars.entries()) {
		if (root && analysis.直取根.has(root))
			直取字形.set(输入.字[i].字形, 编号转根名(root));
	}
	const 拆分 = analysis.基本拆分;
	const 导出拆分 = 输入.部件.map((件, i) => {
		const 扩号 =
			analysis.解.extended_splits[评分数据.输入.components[i].id] ?? -1;
		const 展示扩 = 扩号 >= 0 ? 件.扩展拆法?.[扩号] : undefined;
		if (展示扩?.借音)
			导出映射[展示扩.正根] = { element: `声-${展示扩.借音.声母}` };
		const 基本 = 件.拆分[拆分[i]];
		const 字根 = 基本.map((h) => 件.候选[h].字根[0]);
		const 取根 = (h: number) => ({
			名称: 件.候选[h].字根[0],
			笔画: 件.候选[h].笔画,
		});
		const 选项 = 评分数据.输入.components[i].extended_splits?.[扩号];
		const 扩展拆分 =
			选项 && "last_first" in 选项
				? [
						取根(
							基本[
								确保存在(
									选项.last_first[拆分[i]] ?? undefined,
									"末首取法缺少末根",
								)
							],
						),
						取根(基本[0]),
					]
				: 展示扩 && [
						{
							名称: 展示扩.借音 ? 展示扩.正根 : 编号转根名(展示扩.正根),
							笔画: 展示扩.正根笔画,
						},
						...展示扩.余根.map(取根),
					];
		const 整字根 = 直取字形.get(件.id);
		return {
			字形: `字形-${件.id.toString(16).padStart(5, "0")}`,
			字根,
			重复: !整字根 && !扩展拆分 && 字根.length === 1 ? 2 : 1,
			...(整字根 ? { 整字根 } : {}),
			...(扩展拆分 ? { 扩展拆分 } : {}),
		};
	});
	const 码表行 = 生成码表行(评分数据, 全码, 简长);
	校验配置结构(配置);
	const { 字库, 取形, 冻结 } = 输入;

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
	type 字根出现 = { 名称: string; 笔画: number[] };
	function 部件取根(节点: 节点): 字根出现[] {
		const 序号 = 确保存在(部件表.get(节点.形.id), "找不到预处理部件");
		const 件 = 输入.部件[序号];
		return 件.拆分[拆分[序号]].map((i, k) => {
			const 候选 = 件.候选[i];
			const 名称 = 候选.字根[0];
			const 求解名 = 编号转根名(
				评分数据.输入.components[序号].splits[拆分[序号]][k],
			);
			if (
				(输入.折叠映射[名称] ?? 名称) !== 求解名 ||
				!键序[0].toLowerCase().includes(取键(名称))
			)
				throw Error("所选候选不是小集合字根");
			return {
				名称,
				笔画: 候选.笔画.map((笔) => 节点.笔画[笔 - 1]).filter((笔) => 笔 >= 0),
			};
		});
	}
	const 根图 = new Map<string, string[]>();
	function 取显示根图(名称: string) {
		let paths = 根图.get(名称);
		if (paths === undefined) {
			const 形 = 确保存在(
				字库.获取字形(Number.parseInt(名称.slice(3, 8), 16)),
				`缺少显示字根：${名称}`,
			);
			paths = 生成笔画路径(形.图形盒子.获取笔画列表());
			根图.set(名称, paths);
		}
		return paths;
	}
	function 分析字形(id: number) {
		const 形 = 取形(id);
		const 笔画 = 形.图形盒子.获取笔画列表();
		const 分部信息 = 冻结.get(id);
		const 树 = 是部件(形) ? 定位笔画(形) : 确保存在(分部信息, "缺少分部树").树;
		let 根: 字根出现[];
		let 另取正根 = false;
		let 次数 = 1;
		let 正部位 = -1;
		let 正根位置: ReturnType<typeof 判定正根位置> | undefined;
		let 余部拆分: 余部拆分 | "整字直取";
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
			另取正根 = 扩展拆分 !== undefined;
			根 = 扩展拆分
				? 扩展拆分.slice(0, 3).map(({ 名称, 笔画 }) => ({
						名称,
						笔画: 笔画.map((p) => 树.笔画[p - 1]),
					}))
				: 基本根.slice(0, 3);
			次数 = 重复;
			余部拆分 = 判定余部拆分([树], 根, 树);
		} else {
			const {
				分部,
				正部位: 位置,
				来源,
				余部,
				余节点,
			} = 确保存在(分部信息, "缺少冻结分部");
			正部位 = 位置;
			根 =
				"字根" in 分部.正根
					? [{ 名称: 分部.正根.字根, 笔画: 来源.笔画.filter((笔) => 笔 >= 0) }]
					: 部件取根(来源).slice(0, 1);
			正根位置 = 判定正根位置(树, 正部位, 根[0].笔画);
			for (const [i, 请求] of 分部.余根.entries())
				根.push(...部件取根(余节点[i]).slice(0, 请求.数量));
			余部拆分 = 判定余部拆分(余部, 根.slice(1), 树);
		}

		return {
			形,
			树,
			正部位,
			正根位置,
			余部拆分,
			根,
			基本根,
			笔画,
			次数,
			另取正根,
			直取,
		};
	}
	// ID 依次对应横、竖、撇、点、乙。
	const 单笔图 = [0x00000, 0x00002, 0x00004, 0x00006, 0x00015].map((id, i) => {
		const 形 = 确保存在(字库.获取字形(id), `缺少代表笔画 ${id.toString(16)}`);
		const 笔画 = 形.图形盒子.获取笔画列表();
		if (笔画.length !== 1) throw Error(`代表笔画不是单笔：${id.toString(16)}`);
		return [String(i + 1), 生成笔画路径(笔画)] as const;
	});
	const 字形表 = new Map<number, ReturnType<typeof 分析字形>>();
	function 取拆分(id: number) {
		let 拆法 = 字形表.get(id);
		if (!拆法) {
			拆法 = 分析字形(id);
			字形表.set(id, 拆法);
		}
		return 拆法;
	}
	return {
		评分数据,
		全码,
		简长,
		analysis,
		输入,
		配置,
		导出拆分,
		码表行,
		取归并终点,
		取键,
		取拆分,
		取显示根图,
		根图,
		是根名,
		是字形根,
		单笔图,
		全键,
		键序,
	};
}
export type 导出数据 = ReturnType<typeof 准备导出>;
export function 生成码表和字根表(数据: 导出数据, inkscape = "inkscape") {
	const { 配置, 码表行 } = 数据;
	const 导出码表 = 码表行.map(({ 字, 全码 }) => `${字}\t${全码}\n`).join("");
	const 简码文本 = 码表行
		.map(({ 字, 简码 }) => (简码 ? `${字}\t${简码}\n` : ""))
		.join("");

	const svg = 生成字根图(数据);
	return {
		"config.yaml": dump(配置),
		"code.txt": 导出码表,
		"short-code.txt": 简码文本,
		"root-chart.svg": svg,
		"root-chart.png": 转换SVG(svg, "png", inkscape),
		"root-chart.pdf": 转换SVG(svg, "pdf", inkscape),
	};
}
export function 保存产物(产物: Record<string, string | Buffer>) {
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
}
export function 转换SVG(
	svg: string,
	格式: "png" | "pdf",
	inkscape = "inkscape",
): Buffer {
	const 目录 = mkdtempSync(join(tmpdir(), "feihua-"));
	try {
		const 前缀 = join(目录, "chart");
		writeFileSync(`${前缀}.svg`, svg);
		const 转换 = spawnSync(
			inkscape,
			[
				`${前缀}.svg`,
				"--export-area-page",
				`--export-type=${格式}`,
				格式 === "pdf" ? "--export-text-to-path" : "--export-width=2520",
				`--export-filename=${前缀}.${格式}`,
			],
			{ encoding: "utf8", env: { ...process.env, GDK_BACKEND: "none" } },
		);
		if (转换.error || 转换.status !== 0)
			throw Error(
				`${格式.toUpperCase()} 转换失败（退出码 ${转换.status}，信号 ${转换.signal}）。\n${转换.error?.message ?? 转换.stderr}`,
			);
		return readFileSync(`${前缀}.${格式}`);
	} finally {
		rmSync(目录, { recursive: true, force: true });
	}
}
function 生成字根图(数据: 导出数据) {
	const {
		输入,
		配置,
		评分数据,
		analysis,
		是根名,
		是字形根,
		单笔图,
		全键,
		键序,
		取归并终点,
		取键,
		取拆分,
		取显示根图,
	} = 数据;
	const { 取形, 字库 } = 输入;
	const 映射 = 确保存在(配置.form, "缺少 form").mapping;
	const 笔画 = ["⼀", "⼁", "⼃", "⼂", "乙"];
	const 配色 = {
		B: { 字: "#7950a4", 底: "#faf7fd", 边: "#d7c7e7" },
		A: { 字: "#3065a0", 底: "#f7faff", 边: "#c5d6ea" },
		绿: { 字: "#29816a", 底: "#f3fbf7", 边: "#bfdfd1" },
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

	for (const { 字形 } of 输入.字) {
		for (const { 名称 } of 取拆分(字形).根)
			if (是根名(名称)) 展示字根.add(名称);
	}
	const 同笔符号 = new Map(
		输入.同笔主根.map((名, i) => [名, ["２", "３", "４"][i]]),
	);
	for (const 名 of 展示字根) {
		if (同笔符号.has(取归并终点(名).名称)) 展示字根.delete(名);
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
			return {
				id,
				笔画名称,
				特征: 重排特征(件),
				签名: 笔形签名(
					件,
					笔画名称.map((_, i) => i),
				),
			};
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

	const 顺位 = { 免计: 0, 声母: 0, 韵母: 0, 形托: 1, 无理: 2 };
	const 字色 = {
		免计: 配色.B.字,
		声母: 配色.A.字,
		韵母: 配色.B.字,
		形托: 配色.绿.字,
		无理: 配色.无理,
	};
	const 键笔画 = new Map<string, string[]>();
	for (const [位, 符号] of 笔画.entries()) {
		if (!展示字根.has(String(位 + 1))) continue;
		const 键 = 取键(String(位 + 1));
		const 符号组 = 键笔画.get(键) ?? [];
		符号组.push(符号);
		键笔画.set(键, 符号组);
	}

	type 根组 = { 终点: string; 键: string; 字根: string[]; 方式: 记忆方式 };
	const 分组 = new Map<string, 根组>();
	const 同笔组表 = new Map<string, { 键: string; 成员: string[] }>();
	for (const [主名] of 同笔符号) {
		const 块 = new Set<string>([主名]);
		for (let n = 0; n !== 块.size; ) {
			n = 块.size;
			for (const 组 of 评分数据.输入.same_key_groups) {
				const 名称组 = 组.map(编号转根名);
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
	const 展开折叠 = (id: string) =>
		输入.折叠成员[编号转根名(id)] ?? [编号转根名(id)];
	const 同笔成员集 = new Set([...同笔组表.values()].flatMap((项) => 项.成员));
	for (const { id, weak } of 评分数据.输入.roots) {
		if (
			weak &&
			analysis.键[id] &&
			!键序[0].toLowerCase().includes(analysis.键[id])
		)
			for (const 名 of 展开折叠(id)) 展示字根.delete(名);
	}
	const 附形表 = new Map<string, string[]>();
	for (const { id } of 评分数据.输入.roots) {
		const 值 = analysis.解.assignments[id];
		if (!值?.startsWith("^")) continue;
		const 父 = 值.slice(1);
		const 列 = 附形表.get(父) ?? [];
		列.push(id);
		附形表.set(父, 列);
	}
	for (const [主根, 方式] of analysis.主根) {
		const 附形 = 附形表.get(主根) ?? [];
		const 终点 = 编号转根名(主根);
		const 字根 = [主根, ...附形]
			.flatMap(展开折叠)
			.filter((名) => !同笔成员集.has(名));
		if (字根.length)
			分组.set(终点, { 终点, 键: analysis.键[主根], 字根, 方式 });
	}
	if (!分组.size && !同笔组表.size) throw Error("配置中没有启用的字形字根");
	const 同笔图例 = new Map<string, string[]>();
	for (const [终点名, { 键, 成员 }] of 同笔组表) {
		const 符号 = 确保存在(同笔符号.get(终点名), 终点名);
		同笔图例.set(符号, [终点名, ...成员.filter((名) => 名 !== 终点名)]);
		键笔画.set(键, [...(键笔画.get(键) ?? []), 符号]);
	}
	for (const [主名, 组] of 分组) {
		组.字根 = 组.字根.filter((名) => 展示字根.has(名));
		if (!组.字根.length) {
			分组.delete(主名);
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
			// 五单笔已显示在键格右上角，参与统计但不重复占用字根网格。
			.map((组) => ({
				...组,
				字根: 组.字根.filter(是字形根),
			}))
			.filter((组) => 组.字根.length > 0)
			.sort((甲, 乙) => 顺位[甲.方式] - 顺位[乙.方式]);
		for (const 组 of 本键组) {
			const 剩余 = 每行根数 - (起格 % 每行根数);
			// 字根统一落在网格上；短归并组不跨行，无理区从新行开始。
			if (
				剩余 < 每行根数 &&
				(组.字根.length > 剩余 || (组.方式 === "无理" && !上组无理))
			)
				起格 += 剩余;
			组列表.push({ ...组, 起格 });
			起格 += 组.字根.length;
			上组无理 = 组.方式 === "无理";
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
	行高.fill(Math.max(...行高.slice(1)), 1);
	const 图高 = 146 + 行高.reduce((和, 高) => 和 + 高, 0) + 间距 * 3 + 30;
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
					字库.查询字符的字形(如字符.value)?.[0],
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
	let 图例横 = 边距;
	for (const 方式 of ["韵母", "声母", "形托", "无理"] as const) {
		const 名称 = 方式 === "韵母" ? "韵母与笔画" : 方式;
		const 色 = 字色[方式];
		矩形(图例横, 100, 14, 14, 色, 色, 3);
		文本(图例横 + 23, 114, 名称, 18, 色);
		图例横 += 60 + 名称.length * 18;
	}
	const 键中标 = new Map<string, string[]>();
	for (const 声 of [
		...Object.keys(analysis.声键).filter((s) => s !== "0"),
		"0",
	]) {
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
			const 中标 = 键中标.get(键);
			if (中标) {
				const 中号 = 中标.length === 1 ? 19 : 16;
				const 间隔 = 5;
				const 宽度 = 中标.map((标) => 中号 * (标 === "零声母" ? 3 : 0.6));
				const 总宽 =
					宽度.reduce((和, 宽) => 和 + 宽, 0) + 间隔 * (中标.length - 1);
				let 左 = 横 + (格宽 - 总宽) / 2;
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
					`<g data-group="${转义XML(组.终点)}" data-memory="${组.方式}" data-irrational="${组.方式 === "无理"}"><title>${转义XML(组.字根.join("、"))}</title>`,
				);
				for (const [序, 名称] of 组.字根.entries()) {
					const 路径 = 取显示根图(名称);
					const 格号 = 组.起格 + 序;
					const 字横 = 横 + 正文左距 + (格号 % 每行根数) * 格距;
					const 字纵 = 纵 + 正文顶距 + Math.floor(格号 / 每行根数) * 格距;
					片段.push(
						`<svg data-root="${名称}" x="${字横}" y="${字纵}" width="${字号}" height="${字号}" viewBox="0 0 100 100"><g fill="none" stroke="${字色[组.方式]}" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round">${路径标签(路径)}</g></svg>`,
					);
				}
				片段.push("</g>");
			}
			片段.push("</g>");
		}
		纵 += 高 + 间距;
	}
	// 同笔图例横跨末行空出的两格，每种笔数占一行。
	const 图例左 = 边距 + 6 * (格宽 + 间距);
	const 图例宽 = 格宽 * 2 + 间距;
	const 图例顶 = 纵 - 间距 - 行高[3];
	矩形(图例左, 图例顶, 图例宽, 行高[3], 配色.B.底, 配色.B.边);
	const 图例行距 = Math.min(52, (行高[3] - 18) / 3);
	const 图例列距 = Math.min(
		格距 + 4,
		(图例宽 - 84) / Math.max(...[...同笔图例.values()].map((组) => 组.length)),
	);
	for (const [序, 符号] of [...同笔符号.values()].entries()) {
		const 成员 = 确保存在(同笔图例.get(符号), `缺少同笔图例：${符号}`);
		const 中线 = 图例顶 + 行高[3] / 2 + (序 - 1) * 图例行距;
		片段.push(
			`<g data-legend="${符号}" fill="none" stroke="${配色.B.字}" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round">`,
		);
		文本(
			图例左 + 31,
			中线 + 9,
			符号,
			26,
			配色.B.字,
			'stroke="none" text-anchor="middle"',
		);
		for (const [i, 名] of 成员.entries()) {
			const 路径 = 取显示根图(名)
				.map((径) => `<path d="${转义XML(径)}"/>`)
				.join("");
			片段.push(
				`<svg data-legend-root="${名}" x="${图例左 + 65 + i * 图例列距}" y="${中线 - 字号 / 2}" width="${字号}" height="${字号}" viewBox="0 0 100 100">${路径}</svg>`,
			);
		}
		片段.push("</g>");
	}
	function 统计根数(基本: boolean) {
		const 组 = [...分组.values()].filter(
			(组) => 键序[0].toLowerCase().includes(组.键) === 基本,
		);
		// 同笔字根只在图例中显示，每个符号计一次，保留同组的其他附根。
		return 组.reduce((和, 项) => 和 + 项.字根.length, 基本 ? 同笔图例.size : 0);
	}
	const 统计文本 = `基本字根 ${统计根数(true)} 个・扩展字根 ${统计根数(false)} 个`;
	文本(宽 - 边距, 65, 统计文本, 21, "#617380", 'text-anchor="end"');

	const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="297mm" height="210mm" viewBox="0 0 ${宽} ${页高}" role="img" aria-labelledby="title desc">
<title id="title">冰雪飞花 beta 字根图</title><desc id="desc">键序 ${键序.join("、")}。归并字根同组排列，右下角为二、三、四同笔字根图例。</desc>
<rect width="${宽}" height="${页高}" fill="#ffffff"/>
<g font-family="PingFang SC, Noto Sans CJK SC, Source Han Sans SC, sans-serif" transform="translate(${平移横} ${平移纵}) scale(${缩放})">${片段.join("\n")}</g></svg>\n`;

	return SVG;
}

// 命令行入口
if (import.meta.main) {
	const help = { type: "boolean", short: "h" } as const;
	if (process.argv[2] === "--export") {
		const { values } = parseArgs({
			args: process.argv.slice(3),
			options: {
				help,
				input: { type: "string", default: 默认输入 },
				solution: { type: "string", default: join(输出目录, "solution.json") },
				inkscape: { type: "string" },
			},
		});
		if (values.help) {
			console.log(
				"bun run feihua:export [--solution <解>] [--input <输入>] [--inkscape <路径>]",
			);
			process.exit(0);
		}
		const 解 = JSON.parse(readFileSync(values.solution, "utf8"));
		const 数据 = 准备导出(解, loadData(values.input));
		保存产物(生成码表和字根表(数据, values.inkscape));
		console.log(`已导出字根表和 ${数据.码表行.length} 条字码到 ${输出目录}`);
	} else {
		const { values } = parseArgs({ options: { help } });
		if (values.help) {
			console.log("bun run feihua  生成 feihua/output/input.json");
			process.exit(0);
		}
		const { 字频, 缓存 } = await 初始化飞花();
		const 原文 = 读取配置();
		const { 输入, 字根统计 } = 准备飞花(字频, { 原文, 缓存 });
		保存输入(输入, 原文);
		console.log(
			`已生成 ${默认输入}（${输入.chars.length} 字形，${输入.components.length} 部件，${输入.roots.length} 字根）`,
		);
		console.log(
			`初始字根数 ${字根统计.总必选根数} / ${字根统计.根数上限}（含固定根）`,
		);
		console.log(字根统计.补集合摘要);
	}
}
