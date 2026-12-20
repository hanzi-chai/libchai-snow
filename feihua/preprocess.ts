import { createHash } from "node:crypto";
import {
	mkdirSync,
	readFileSync,
	renameSync,
	rmdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
	GF0014映射,
	合并分类器,
	合并拼写运算,
	type 基本字形数据,
	type 基本部件数据,
	type 复合体数据,
	type 字形,
	字形库,
	type 字形拼写运算,
	字集过滤查找表,
	应用拼写运算,
	拼写运算查找表,
	是部件,
	构建字库,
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
	收集模式字形,
	生成配置数据,
	type 配置数据,
	限定字形,
} from "../common/glyph-config.ts";
import {
	定位笔画,
	比较笔画顺序,
	笔形签名 as 生成笔形签名,
	确保存在,
	type 笔画节点 as 节点,
} from "../common/glyphs.ts";
import { 基本拆分配色 } from "../common/palette.ts";
import { 收录字根 } from "../common/remote-root.ts";
import {
	修改归并记录,
	修改形托记录,
	type 单元,
	单元文件,
	归并原因,
	归并文件,
	type 归并记录,
	形托文件,
	读取单元记录,
	读取归并记录,
	读取形托记录,
} from "../common/rules.ts";
import { 判定正根位置, 显示笔序, 显示配置 } from "./display.ts";
import {
	SMALL_MEMORY_COST_LIMIT,
	TOTAL_ROOT_LIMIT,
	关联成本,
	取声母比例,
	type 求解字根,
	type 求解扩展拆分,
	type 求解来源,
	type 求解部件,
	独立线索,
	type 英文键域,
	type 飞花输入,
	默认声键,
} from "./score.ts";

export const 输出目录 = join(import.meta.dirname, "output");
const 默认输入 = join(输出目录, "input.json");
const 小集合 = "aoeiuv;/";
const 补集合 = "bpmfdtnlgkhjqxzcsryw,.";
const 全集合 = 小集合 + 补集合;
export const 键域 = { 小集合, 补集合, 全集合 };
const 意符优先字 =
	"丕刈划刖列刘判刹刮劝功叩召吝否告和垄墨坌姜孜岔帛彰志忿恙悲戏戕攻敉敏敦敌故政斐斛斧斫柔欢欣欲歆桀汞畋盆盘瞽砻硕紊翊翔翡翮聋背胡致舅蜚蟊袭裴观贡贫败赦辈辜邓邛邝邯邺郅郝郭郫郸鄣釜难雀雉靓项顺顼颀颁颇飒魄鸡鸪鸹鹆鹑鹎鹘默对";
// 棼继续从上部取根，避免分夺取正部。
const 首部优先 = new Set([0x4b74c]);
// 指定字的完整正根，其他字分部时不新增这些取根选项。
const 定字正根 = new Map([
	[0x0262a, 0x00456], // 畅取申
	[0x1b80f, 0x00457], // 厣取甲
	[0x2a515, 0x00317], // 尝取云
	[0x25705, 0x25203], // 匏取夸
	[0x2a833, 0x5d206], // 喾取告
	[0x42b0e, 0x4260f], // 整取敕
	[0x84705, 0x00554], // 鼻取自
	[0xd814b, 0x1e22b], // 营取吕
	[0x35a0f, 0x00299], // 麽取么
]);
// 专用正根只供指定复合体使用，不改变其他字的拆分和整字直取资格。
const 专用正根 = new Map([
	[0x0e604, 0x00107], // 亭取丁
	[0x0ea20, 0x00452], // 叠取且
	[0x4630f, 0x0810e], // 於取方
	[0x46507, 0x0810e], // 旁取方
	[0x51407, 0x15104], // 毖取比
	[0x5160b, 0x15104], // 鹿取比
]);
const 根名 = (id: number) => `字形-${格式化字形ID(id)}`;
// ============================================================================
// 方案手写配置（原 config.ts）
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
const 同笔键 = "v;/";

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
		0x00288, 0x08107,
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
	].map(根名),
);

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
const 两端包围 = (op: "⿲" | "⿳", ends?: number[]): 字形拼写运算 => ({
	from: 结构(op, 变量(1, ends), 变量(2), 变量(ends ? 3 : 1, ends)),
	to: 结构(
		"⿴",
		结构(op === "⿲" ? "⿰" : "⿱", 变量(1), 变量(ends ? 3 : 1)),
		变量(2),
	),
});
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

const 共享数据 = JSON.parse(
	readFileSync(join(默认数据目录, "glyphs.json"), "utf8"),
) as 基本字形数据[];
const 共享字形 = new Map(共享数据.map((形) => [形.id, 形]));
const 共享字符 = JSON.parse(
	readFileSync(join(默认数据目录, "characters.json"), "utf8"),
);
export const 创建字库 = (配置: 配置) => 构建字库(配置, 共享字符, 共享数据);

const 飞花退化笔名: Partial<Record<笔画名称, 笔画名称>> = {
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
			{
				from: 结构(
					"⿱",
					变量(
						1,
						[
							0x00146, 0x00143, 0x00227, 0x00175, 0x017b7, 0x0832b, 0x0cf1c,
							0x0e300, 0x0e402, 0x0e500, 0x0e518, 0x0e60d, 0x0e704, 0x0ec0e,
							0x1c209, 0x21104, 0x2510c, 0x25b03, 0x2a107, 0x2a10e, 0x57106,
							0x7674a, 0x8c118, 0x8c6af,
						],
					),
					变量(2),
				),
				to: 结构("⿵", 变量(1), 变量(2)),
			},
			两端包围("⿲"),
			{
				from: 结构(
					"⿳",
					变量(1, [0x1e22a]),
					变量(2, [0x00339, 0x9a100]),
					变量(1),
				),
				to: 结构("⿴", 结构("⿱", 变量(1), 变量(1)), 变量(2)),
			},
			两端包围("⿲", [0x08422, 0x08421]),
			{ from: 0xd772f, to: 结构("⿴", 0x403a3, 0x0c112) },
			两端包围("⿳", [0x00215, 0x00224]),
		],
		glyphs: [
			// 交按「六、乂」分部。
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
		],
		character_set: "minimal",
		glyph_sources: ["G"],
	},
};

// ============================================================================
// 数据类型与核心算法
// ============================================================================

type 报告归并类 = {
	id: number;
	原因: string;
	成员: string[];
	强: boolean;
	折叠?: boolean;
};
type 安排 = string | { element: string };
type 根 = {
	名称: string;
	落键: keyof typeof 键域;
	核心: boolean;
	准核心?: boolean;
	弱字根用字?: string;
	备选: boolean;
	空间: 安排[];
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
type 正根取法 = {
	标识: string;
	id: number;
	正根: string;
	笔画: number[];
	余拆: number[][];
	禁用: boolean;
};
type 扩展拆法展示 = { 正根: string; 正根笔画: number[]; 余根: number[] };
type 部件输入 = {
	id: number;
	单元: 单元[];
	候选: 候选[];
	拆分: number[][];
	扩展拆法?: 扩展拆法展示[];
};
type 字输入 = { 字: string; 字形: number; 声母: string[] };

type 拆分公理 = "connected" | "unit";
type 同根数规则 = "continuous-first" | "large-first" | "random";
const 默认拆分公理: 拆分公理 = "unit";
export type 飞花展示数据 = {
	配置: 配置;
	读音频数: Map<string, Map<string, number>>;
	同笔主根: [string, string, string];
	折叠映射: Record<string, string>;
	折叠成员: Record<string, string[]>;
	字根: 根[];
	部件: 部件输入[];
	复合体: 分部[];
	字: 字输入[];
};

export function 重排特征(件: 部件) {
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

export function 查重排(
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

function 按展开笔画取部件(形: 字形): 部件 {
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

const 禁用取法文件 = new URL("./disabled-heads.yaml", import.meta.url);
function 读取配置() {
	return {
		归并: readFileSync(归并文件, "utf8"),
		形托: readFileSync(形托文件, "utf8"),
		禁用取法: readFileSync(禁用取法文件, "utf8"),
		单元: readFileSync(单元文件, "utf8"),
	};
}
type 配置原文 = ReturnType<typeof 读取配置>;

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
function 统计弱字根({ roots, chars }: 飞花输入) {
	const 唯一用字 = new Map<string, string>();
	for (const 字 of chars) {
		const 正根 = 字.sources?.[0];
		if (!正根 || !("root" in 正根)) continue;
		唯一用字.set(正根.root, 唯一用字.has(正根.root) ? "" : 字.char);
	}
	const 弱字根 = new Map<string, string>();
	for (const { id, domain } of roots) {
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

function 扩展正根标识(分: 求解扩展拆分) {
	return "root" in 分 ? `r:${分.root}` : `i:${分.initial}`;
}

function 扩展约束(部件列表: 求解部件[]) {
	const 组表 = new Map<string, string[]>();
	for (const 件 of 部件列表) {
		const 正根集 = new Set(件.extended_splits?.map(扩展正根标识));
		const 正根 = 正根集.size === 1 ? [...正根集][0] : undefined;
		if (正根 === undefined) continue;
		const 组 = 组表.get(正根) ?? [];
		组.push(件.id);
		组表.set(正根, 组);
	}
	return [...组表.values()].filter((组) => 组.length > 1);
}

function 笔名键(笔画: { feature: 笔画名称 }[]) {
	return 笔画.map(({ feature }) => 飞花退化笔名[feature] ?? feature).join(",");
}

function 笔顺块连通(件: 部件, 笔画: number[], 原笔位?: number[]) {
	const 块: number[][] = [];
	for (const p of 笔画) {
		const 尾 = 块.at(-1);
		if (尾 && 尾.at(-1) === p - 1) 尾.push(p);
		else 块.push([p]);
	}
	const 可达 = new Set([0]);
	const 队列 = [0];
	for (const cur of 队列)
		for (let i = 0; i < 块.length; i++)
			if (
				!可达.has(i) &&
				块[cur].some((a) =>
					块[i].some(
						(b) =>
							件.拓扑.新关系矩阵[原笔位?.[a] ?? a][原笔位?.[b] ?? b] !==
							undefined,
					),
				)
			) {
				可达.add(i);
				队列.push(i);
			}
	return 可达.size === 块.length;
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

function 穷举候选(
	件: 部件,
	单元列表: 单元[],
	公理: 拆分公理 | "仅保全单元",
	已取: number[] = [],
) {
	// 已取的正根由完整单元和独立笔画组成。余下单元按压紧后的笔序检查间隙。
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
	const 合法 =
		公理 === "unit"
			? 间隙可归因
			: (笔画: number[]) => 笔顺块连通(件, 笔画, 原笔位);
	const 列表: { 笔画: number[]; 签名: string; 笔名: string }[] = [];
	const 遍历 = (位: number, 已选: number[]) => {
		if (位 < 原子.length) {
			遍历(位 + 1, 已选);
			遍历(位 + 1, [...已选, ...原子[位]]);
			return;
		}
		if (!已选.length) return;
		const 笔序 = [...已选].sort((a, b) => a - b);
		if (
			公理 !== "仅保全单元" &&
			!合法(笔序) &&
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
	遍历(0, []);
	return 列表.sort(
		(a, b) =>
			a.笔画[0] - b.笔画[0] ||
			b.笔画.length - a.笔画.length ||
			a.签名.localeCompare(b.签名),
	);
}

function 合法拆分(
	笔数: number,
	候选列表: 候选[],
	已取: number[] = [],
): number[][] {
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
	const 剩余 = 已取.reduce((掩码, 笔) => 掩码 ^ (2 ** (笔 - 1)), 2 ** 笔数 - 1);
	return 枚举(剩余).sort((a, b) => a.length - b.length);
}

function 有跳笔(分: number[], 候选: 候选[]) {
	// 候选笔位严格递增，首末笔覆盖的区间长度等于笔数时连续。
	return 分.some((i) => {
		const { 笔画 } = 候选[i];
		return 笔画[笔画.length - 1] - 笔画[0] + 1 !== 笔画.length;
	});
}

function 比较拆分优先级(
	a: number[],
	b: number[],
	候选: 候选[],
	规则: 同根数规则,
) {
	if (a.length !== b.length || 规则 === "random") return a.length - b.length;
	if (规则 === "continuous-first") {
		const 差 = Number(有跳笔(a, 候选)) - Number(有跳笔(b, 候选));
		if (差) return 差;
	}
	for (let i = 0; i < a.length; i++) {
		const 笔数差 = 候选[b[i]].笔画.length - 候选[a[i]].笔画.length;
		if (笔数差 !== 0) return 笔数差;
	}
	return 0;
}

// 每个笔位组在认同后只有一个根。尚未分配编号的根用完整笔形签名比较。
function 剪枝基本拆分(
	件: 部件输入,
	必在小集合: ReadonlySet<string>,
	规则: 同根数规则,
) {
	const { 候选, 拆分 } = 件;
	const 比较 = (a: number[], b: number[]) => 比较拆分优先级(a, b, 候选, 规则);
	拆分.sort(比较);
	const 保留: number[][] = [];
	const 依赖: string[][] = [];
	let 根数上限 = Infinity;
	for (const 分 of 拆分) {
		if (分.length > 根数上限) break;
		const 需启用 = new Set(
			分.map((j) => 候选[j].字根[0]).filter((名) => !必在小集合.has(名)),
		);
		// 首个可行项即唯一基本拆分。以前项必然可行为条件剪枝。
		if (依赖.some((前) => 前.every((名) => 需启用.has(名)))) continue;
		if (!需启用.size) 根数上限 = 分.length;
		保留.push(分);
		依赖.push([...需启用]);
	}
	return 保留;
}

function 分部取根(
	形: Exclude<字形, 部件>,
	查根: (g: 字形) => string | undefined,
	优先: Set<number>,
): 冻结分部 {
	const 部分 = 形.部分列表;
	const 指定 = 专用正根.get(形.id) ?? 定字正根.get(形.id);
	let 位置: number;
	if (指定 !== undefined) {
		位置 = 部分.findIndex((子) => 子.id === 指定);
		if (位置 < 0) throw Error(`${根名(形.id)} 缺少指定正部 ${根名(指定)}`);
	} else {
		const 包围 = !/[⿰⿲⿱⿳]/.test(形.结构描述字符);
		const [首根, 末根] = [查根(部分[0]), 查根(部分[部分.length - 1])];
		const 取末 =
			!首部优先.has(形.id) &&
			(首根 !== undefined
				? 末根 !== undefined && 部分.length === 2 && !包围 && 优先.has(形.id)
				: 末根 !== undefined || 包围);
		位置 = 取末 ? 部分.length - 1 : 0;
	}
	const 正部 = 部分[位置];
	let 正形 = 正部;
	let 正根深度 = 0;
	let 正根 = 指定 === undefined ? 查根(正形) : 根名(指定);
	while (正根 === undefined && !是部件(正形)) {
		正形 = 正形.部分列表[0];
		正根深度++;
		正根 = 查根(正形);
	}
	const 余部 = 部分.filter((_, i) => i !== 位置);
	const 首部件 = (g: 字形): number => {
		let cur = g;
		while (!是部件(cur)) cur = cur.部分列表[0];
		return cur.id;
	};
	const 余根: 分部["余根"] =
		余部.length === 1 && 是部件(余部[0])
			? [{ 部件: 余部[0].id, 数量: 2 }]
			: (余部.length === 1 && !是部件(余部[0])
					? 余部[0].部分列表.slice(0, 2)
					: 余部.slice(0, 2)
				).map((g) => ({ 部件: 首部件(g), 数量: 1 }));
	return {
		正部位: 位置,
		正根深度,
		分部: {
			id: 形.id,
			正部: 正部.id,
			正根: 正根 === undefined ? { 部件: 正形.id } : { 字根: 正根 },
			余部: 余部.map((g) => g.id),
			余根,
		},
	};
}

export type 余部拆分 = "顺序完整" | "顺序前缀" | "跳取左右" | "跳取其他";

export function 首部件(节点: 节点): 节点 {
	let 当前 = 节点;
	while (!是部件(当前.形)) 当前 = 确保存在(当前.子项[0], "缺少首部件");
	return 当前;
}

export function 判定余部拆分(
	余部: readonly 节点[],
	余根: readonly { 笔画: readonly number[] }[],
	结构?: string,
): 余部拆分 {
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

export function 余根来源(余部: 节点[]): 节点[] {
	if (余部.length === 1)
		return 是部件(余部[0].形) ? 余部 : 余部[0].子项.slice(0, 2).map(首部件);
	return 余部.map(首部件);
}

function 固定键域字根(输入: 飞花输入, 域: "small" | "complement") {
	const 必有 = new Set<string>();
	for (const 根 of 输入.roots) {
		const 匹配 =
			域 === "small"
				? 根.domain === "small" || 根.domain === "same_stroke"
				: 根.domain === "complement";
		if (匹配 && !根.optional) 必有.add(根.id);
	}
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
				?.anchors?.some((声) =>
					[...分量].every((r) => 根表.get(r)?.anchors?.includes(声)),
				)
		)
			return "补集合必选根未能验证零成本";
	}
	return `补集合必选最低记忆成本 0（${根表.size} 个视觉根）`;
}

type 冻结分部 = { 正部位: number; 正根深度: number; 分部: 分部 };

function 初始基本拆分(
	输入: 飞花输入,
	部件输入列表: readonly 部件输入[],
	必在小集合: ReadonlySet<string>,
) {
	const 拆分表 = new Map<string, { 字根: string; 笔画: number[] }[]>();
	for (const [i, 件] of 输入.components.entries()) {
		// 输入中的拆分已按本轮优先规则排序。
		const 选号 = 件.splits.findIndex((分) =>
			分.every((r) => 必在小集合.has(r)),
		);
		if (选号 < 0) throw Error(`部件 ${件.id} 缺少基线拆分`);
		const 展示件 = 部件输入列表[i];
		拆分表.set(
			件.id,
			件.splits[选号].map((字根, k) => ({
				字根,
				笔画: 展示件.候选[展示件.拆分[选号][k]].笔画,
			})),
		);
	}
	return 拆分表;
}

function 生成初始拆分表(
	输入: 飞花输入,
	字列表: readonly 字输入[],
	初始拆分: ReturnType<typeof 初始基本拆分>,
	必在小集合: ReadonlySet<string>,
) {
	const 必在补集合 = 固定键域字根(输入, "complement");
	const 首根键域 = (根: string) =>
		必在小集合.has(根) ? "小集合" : 必在补集合.has(根) ? "补集合" : "全集合";
	const 取部件 = (id: string) =>
		确保存在(初始拆分.get(id), `部件 ${id} 缺少初始拆分`);
	return 输入.chars
		.flatMap((字, 序号) => {
			const 形码: string[] = [];
			if (字.whole !== undefined) {
				for (const 根 of 取部件(字.whole).slice(0, 3)) 形码.push(根.字根);
				// 单根部件成字重复取两次，复合体引用该部件时只取一次。
				if (形码.length === 1) 形码.push(形码[0]);
			} else {
				for (const 源 of 确保存在(字.sources, `缺少取根来源：${字.char}`)) {
					if ("root" in 源) 形码.push(源.root);
					else {
						const 根 = 取部件(源.component)[源.index];
						if (根) 形码.push(根.字根);
					}
				}
			}
			if (形码.length < 2 || 形码.length > 3)
				throw Error(`初始形码长度异常：${字.char}`);
			const 比例 = 取声母比例(字.initial_counts ?? [1]);
			const 拆分 = {
				字: 字.char,
				字形: 格式化字形ID(字列表[序号].字形),
				首根键域: 首根键域(形码[0]),
				形码: 形码.map((id) => (id.length === 5 ? `字形-${id}` : id)),
			};
			return 字.initials.map((声母, i) => ({
				...拆分,
				声母,
				频数: 字.frequency * 比例[i],
			}));
		})
		.sort((甲, 乙) => 乙.频数 - 甲.频数);
}

function 汇总复合体(
	输入: 飞花输入,
	字列表: readonly 字输入[],
	必在小集合: ReadonlySet<string>,
	初始拆分: ReturnType<typeof 初始基本拆分>,
	复合体: readonly 字形[],
	取显示笔序: (形: 字形) => number[],
	冻结: ReadonlyMap<number, 冻结分部>,
	整件标识: (形: 字形) => string,
	折叠映射: ReadonlyMap<string, string>,
) {
	const 输入字根 = new Set(输入.roots.map((根) => 根.id));

	type 例字 = {
		字: string;
		字形: number;
		第一部: number;
		余部: number[];
	};
	const 字表 = new Map<number, 飞花输入["chars"]>();
	for (const [i, 字] of 输入.chars.entries()) {
		const id = 字列表[i].字形;
		const 同形 = 字表.get(id) ?? [];
		同形.push(字);
		字表.set(id, 同形);
	}
	const 字频 = new Map(
		输入.chars.map(({ char, frequency }) => [char, frequency]),
	);
	type 跳取候选 = { 形: 字形; 字形: Set<number>; 例字: 例字[] };
	const 分组 = {
		跳取其他: new Map<string, 跳取候选>(),
		跳取左右: new Map<string, 跳取候选>(),
	};
	const 正根字数 = new Map<string, number>();
	const 首部正根字数 = new Map<string, number>();
	const 基线字数 = { 跳取其他: 0, 跳取左右: 0 };
	const 核查列表 = [];
	const 取基本根 = (节点: 节点, 数量: number) => {
		const id = 格式化字形ID(节点.形.id);
		return 确保存在(初始拆分.get(id), `缺少部件 ${id} 的基线拆分`)
			.slice(0, 数量)
			.map(({ 笔画 }) => ({
				笔画: 笔画.map((笔) => 节点.笔画[笔 - 1]).filter((笔) => 笔 >= 0),
			}));
	};
	for (const 形 of 复合体) {
		// 中间复合体仍用于分部预览，仅为成字字形生成核查记录。
		const 对应 = 取显示笔序(形);
		const 字 = 字表.get(形.id);
		if (!字) continue;
		const { 分部, 正部位, 正根深度 } = 确保存在(
			冻结.get(形.id),
			"缺少冻结分部",
		);
		const 树 = 定位笔画(形);
		const 正部 = 树.子项[正部位];
		let 来源 = 正部;
		for (let i = 0; i < 正根深度; i++) 来源 = 来源.子项[0];
		const 正根笔画 =
			"字根" in 分部.正根 ? 来源.笔画 : 取基本根(来源, 1)[0].笔画;
		const 余部 = 树.子项.filter((_, i) => i !== 正部位);
		const 余形 = 余部.length === 1 ? 余部[0].形 : 形;
		const 结构 = 是部件(余形) ? undefined : 余形.结构描述字符;
		const 已取 = 余根来源(余部).map((节点, i) => {
			const 请求 = 分部.余根[i];
			if (节点.形.id !== 请求.部件) throw Error("冻结余根来源不一致");
			return 取基本根(节点, 请求.数量);
		});
		const 类型 = 判定余部拆分(余部, 已取.flat(), 结构);
		核查列表.push({
			...分部,
			正部笔画: 正部.笔画.filter((笔) => 笔 >= 0).map((笔) => 对应[笔] + 1),
			正根位置: 判定正根位置(树, 正部位, 正根笔画),
			余部拆分: 类型,
		});

		if ("字根" in 分部.正根) {
			const 名 = 分部.正根.字根;
			正根字数.set(名, (正根字数.get(名) ?? 0) + 字.length);
		} else {
			if (来源.形.id !== 分部.正根.部件) throw Error("冻结正根来源不一致");
			const 名 = 整件标识(来源.形);
			首部正根字数.set(名, (首部正根字数.get(名) ?? 0) + 字.length);
		}
		if (类型 !== "跳取其他" && 类型 !== "跳取左右") continue;
		const 第一部 = 余部.length === 1 ? 余部[0].子项[0] : 余部[0];
		基线字数[类型] += 字.length;
		const 整件 = { 笔画: 第一部.笔画.filter((笔) => 笔 >= 0) };
		const 结果 = 判定余部拆分(余部, [整件, ...已取.slice(1).flat()], 结构);
		if (结果 === 类型) continue;
		const 候选 = 分组[类型];
		const 标识 = 整件标识(第一部.形);
		const 项 = 候选.get(标识) ?? { 形: 第一部.形, 字形: new Set(), 例字: [] };
		项.字形.add(第一部.形.id);
		项.例字.push(
			...字.map(({ char }) => ({
				字: char,
				字形: 形.id,
				第一部: 第一部.形.id,
				余部: 余部.map((节点) => 节点.形.id),
			})),
		);
		候选.set(标识, 项);
	}
	const 排序 = (候选: ReadonlyMap<string, 跳取候选>) =>
		[...候选]
			.map(([标识, 项]) => {
				const 部件 = 是部件(项.形);
				const 名 = 标识.startsWith("字形-") ? 标识 : 根名(项.形.id);
				const 字数 =
					(正根字数.get(标识) ?? 0) +
					(部件 ? (首部正根字数.get(标识) ?? 0) : 0);
				return {
					id: 项.形.id,
					字根: 名,
					同形: [...项.字形],
					类别: 部件 ? "部件" : "复合体",
					已收录: 输入字根.has((折叠映射.get(名) ?? 名).replace(/^字形-/, "")),
					减少: 项.例字.length,
					正根字数: 字数,
					性价比: 部件 && 字数 ? 项.例字.length / 字数 : null,
					例字: 项.例字.sort(
						(甲, 乙) =>
							(字频.get(乙.字) ?? 0) - (字频.get(甲.字) ?? 0) ||
							甲.字.localeCompare(乙.字),
					),
				};
			})
			.sort((甲, 乙) => 乙.减少 - 甲.减少 || 甲.id - 乙.id);
	return {
		核查列表,
		基线字数,
		必在小集合: 必在小集合.size,
		列表: { 跳取其他: 排序(分组.跳取其他), 跳取左右: 排序(分组.跳取左右) },
	};
}

export function 创建融合(配置: 配置) {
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
function 创建缓存(数据 = 共享数据) {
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
		路径: new Map<number, { 笔画: 矢量图形数据; 路径: string[] }>(),
		显示字库: undefined as 字形库 | undefined,
		配置数据: undefined as 配置数据 | undefined,
	};
}

const 小集合键掩码 = (1 << 小集合.length) - 1;
interface 记忆树 {
	键: number;
	成本: number;
	成员: number[];
}

// 核查页另需在未指定键位时求必选根的最低成本。强归并成员同时同键，
// 可以合为一个连通单元。枚举包含首个未安排根的连通子集及其最佳公共键。
function 必选根最优布局(输入: 飞花输入, 根列: number[], 限定键: number[]) {
	const 编号 = Object.fromEntries(输入.roots.map((r, i) => [r.id, i]));
	const 邻居: number[][] = 输入.roots.map(() => []);
	for (const [a, b] of 输入.memory_edges) {
		邻居[编号[a]].push(编号[b]);
		邻居[编号[b]].push(编号[a]);
	}
	const 必选 = new Set(根列);
	const 强组 = 根列.map(() => new Set<number>());
	const 强 = new Map(根列.map((r, i) => [r, 强组[i]]));
	for (const 名单 of [...输入.same_key_groups, ...输入.same_zone_groups]) {
		const 组 = 名单.map((id) => 编号[id]);
		for (const a of 组) for (const b of 组) if (必选.has(b)) 强.get(a)?.add(b);
	}
	const 森林: 记忆树[] = [];
	for (const 起点 of 必选) {
		const 块 = [起点];
		必选.delete(起点);
		for (const r of 块) for (const v of 邻居[r]) if (必选.delete(v)) 块.push(v);
		const 位 = new Map(块.map((r, i) => [r, 1n << BigInt(i)]));
		const 掩码 = (根: Iterable<number>) =>
			Array.from(根).reduce((m, r) => m | (位.get(r) ?? 0n), 0n);
		const 单元 = new Map(
			块.map((r) => {
				const 同组 = new Set([r]);
				for (const a of 同组) for (const b of 强.get(a) ?? []) 同组.add(b);
				return [确保存在(位.get(r), "缺少根位"), 掩码(同组)] as const;
			}),
		);
		const 缓存 = new Map<bigint, { 成本: number; 树: 记忆树[] }>();
		function 求解(集: bigint): { 成本: number; 树: 记忆树[] } {
			if (!集) return { 成本: 0, 树: [] };
			const 已知 = 缓存.get(集);
			if (已知) return 已知;
			let 最佳 = { 成本: Infinity, 树: [] as 记忆树[] };
			const 队列 = new Set([确保存在(单元.get(集 & -集), "缺少首根")]);
			for (const 点 of 队列) {
				const 成员 = 块.filter((r) => 点 & 确保存在(位.get(r), "缺少根位"));
				const 域 = 成员.reduce((m, r) => m & 限定键[r], 小集合键掩码);
				if (!域) continue;
				let 键 = 0,
					最低 = Infinity;
				for (let m = 域; m; m &= m - 1) {
					const k = m & -m;
					for (const r of 成员) {
						const 值 = 独立线索(输入.roots[r], 小集合[Math.log2(k)]).成本;
						if (值 < 最低) {
							最低 = 值;
							键 = k;
						}
					}
				}
				const 成本 = 最低 + (成员.length - 1) * 关联成本;
				const 余 = 求解(集 ^ 点);
				if (成本 + 余.成本 < 最佳.成本)
					最佳 = { 成本: 成本 + 余.成本, 树: [{ 键, 成员, 成本 }, ...余.树] };
				for (
					let m = 掩码(成员.flatMap((r) => 邻居[r])) & 集 & ~点;
					m;
					m &= m - 1n
				)
					队列.add(点 | 确保存在(单元.get(m & -m), "缺少相邻根"));
			}
			缓存.set(集, 最佳);
			return 最佳;
		}
		const 解 = 求解(掩码(块));
		if (!Number.isFinite(解.成本)) return [];
		森林.push(...解.树);
	}
	return 森林;
}

interface 小集合必选分组 {
	键: string;
	有韵母: boolean;
	成本: number;
	固定单笔: boolean;
	有形托: boolean;
	视觉点: string[];
}

interface 小集合必选成本分析 {
	总成本: number;
	上限: number;
	小集合根数: number;
	总必选根数: number;
	根数上限: number;
	视觉根数: number;
	分组: 小集合必选分组[];
}

/** 仅安排必在小集合的根，枚举同笔三键的排列。 */
function 分析小集合必选记忆成本(输入: 飞花输入): 小集合必选成本分析 {
	const 布局根 = 输入.roots;
	const 视觉根: number[] = [];
	let 小集合根数 = 0;
	let 总必选根数 = 0;
	for (let r = 0; r < 布局根.length; r++) {
		const 项 = 布局根[r];
		if (项.optional) continue;
		const 根权 = 项.weight ?? 1;
		总必选根数 += 根权;
		if (项.domain !== "small" && 项.domain !== "same_stroke") continue;
		小集合根数 += 根权;
		视觉根.push(r);
	}
	const 名 = (r: number) => {
		const { id } = 布局根[r];
		return id.length === 1 ? id : `字形-${id}`;
	};
	const 限定键 = 布局根.map((r) =>
		r.fixed_key
			? 1 << 小集合.indexOf(r.fixed_key)
			: r.domain === "same_stroke"
				? 0xe0
				: 小集合键掩码,
	);
	let 森林: 记忆树[] = [];
	let 最低 = Infinity;
	for (const 排列 of 输入.same_stroke_roots
		? ["v;/", "v/;", ";v/", ";/v", "/v;", "/;v"]
		: [""]) {
		输入.same_stroke_roots?.forEach((r, i) => {
			限定键[布局根.findIndex((根) => 根.id === r)] =
				1 << 小集合.indexOf(排列[i]);
		});
		const 候选 = 必选根最优布局(输入, 视觉根, 限定键);
		if (!候选.length && 视觉根.length) continue;
		const 成本 = 候选.reduce((和, 树) => 和 + 树.成本, 0);
		if (成本 < 最低) {
			最低 = 成本;
			森林 = 候选;
		}
	}
	if (!Number.isFinite(最低)) throw Error("小集合必选根没有可行键位");

	const 分组 = 森林.map(({ 键, 成本, 成员 }) => ({
		键: 小集合[Math.log2(键)],
		有韵母: 成员.some((r) =>
			布局根[r].final_keys?.includes(小集合[Math.log2(键)]),
		),
		成本,
		固定单笔: 成员.length === 1 && 布局根[成员[0]].fixed_key !== undefined,
		有形托: 成员.some((r) =>
			布局根[r].shape_keys?.includes(小集合[Math.log2(键)]),
		),
		视觉点: 成员.map(名),
	}));
	return {
		总成本: 分组.reduce((和, 组) => 和 + 组.成本, 0),
		上限: SMALL_MEMORY_COST_LIMIT,
		小集合根数,
		总必选根数,
		根数上限: TOTAL_ROOT_LIMIT,
		视觉根数: 视觉根.length,
		分组,
	};
}

export function 准备飞花(
	字频: ReadonlyMap<string, number>,
	写出 = true,
	{
		拆分公理 = 默认拆分公理,
		同根数规则 = 拆分公理 === "unit" ? "continuous-first" : "random",
		缓存 = 创建缓存(),
		原文 = 读取配置(),
		更新 = { ...原文 },
		服务 = false,
	}: {
		拆分公理?: 拆分公理;
		同根数规则?: 同根数规则;
		缓存?: ReturnType<typeof 创建缓存>;
		原文?: 配置原文;
		更新?: 配置原文;
		服务?: boolean;
	} = {},
) {
	const 开始 = performance.now();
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
	const 归并组 = 读取归并记录(更新.归并);
	const 形托表 = 读取形托记录(更新.形托);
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
	const 指定正根 = [...定字正根.values()].map(根名);
	for (const 名 of new Set([
		...自洽完整正根集,
		...指定正根,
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

	const 完整正根 = new Set(
		[...自洽完整正根集].map((名) => 同形附形.get(名) ?? 名),
	);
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
	const 核心 = 闭包([...核心基本字根集].map((名) => 同形附形.get(名) ?? 名));
	const 小集合必要字根 = 闭包([...核心, ...准核心字根集]);
	const 通用必要字根 = 闭包([...完整正根, ...小集合必要字根]);
	const 必要字根 = 闭包([...通用必要字根, ...指定正根]);
	const 查根 = (形: 字形, 启用: ReadonlySet<string>) => {
		if (是部件(形) && 形.笔画数() === 1)
			return String(分类器[形.笔画列表[0].feature]);
		const 名 = 是部件(形) ? 认同.get(签名(形)) : 根名(形.id);
		return 名 !== undefined && 启用.has(名) ? 名 : undefined;
	};

	const 字列表: 字输入[] = [];
	const 部件集合 = new Map<number, 部件>();
	const 复合体集合 = new Map<number, Exclude<字形, 部件>>();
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

	const 分部列表 = [...复合体集合.values()].sort((a, b) => a.id - b.id);
	const 初始分部 = new Map(
		分部列表.map((形) => [
			形.id,
			分部取根(形, (子) => 查根(子, 完整正根), 优先),
		]),
	);
	const 冻结 = new Map([...初始分部].map(([id, { 分部 }]) => [id, 分部]));
	const 编码字形 = new Set(字列表.map((z) => z.字形));
	// 只有退化笔名逐笔相同才可能同形。命中时仍比较完整拓扑签名。
	const 复合体索引 = new Map<string, 字形[]>();
	for (const 形 of 分部列表) {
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
	const 单元记录 = 读取单元记录(更新.单元);
	const 取候选 = (...参数: Parameters<typeof 穷举候选>) => {
		const [件, 单元, 公理, 已取] = 参数;
		const 键 = JSON.stringify([件.id, 单元, 公理, 已取]);
		let 候选 = 缓存.候选.get(键);
		if (!候选) {
			候选 = 穷举候选(...参数);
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
	// 匹配可落补集合的字根，复合体根按展开笔形匹配。
	const 扩展根认同 = new Map<string, string[]>();
	for (const 名 of 必要字根) {
		if (键域表.get(名) === "小集合") continue;
		const 形 = 取根字形(名);
		const k = 签名(形);
		const 同形 = 扩展根认同.get(k) ?? [];
		同形.push(名);
		扩展根认同.set(k, 同形);
	}

	const 读音部件 = 字列表.filter(({ 字形 }) => {
		const 形 = 取字形(字形);
		return 是部件(形) && !必要字根.has(根名(字形)) && !查根(形, 必要字根);
	});
	const 正根签名 = new Set(扩展根认同.keys());
	for (const { 字形 } of 读音部件) 正根签名.add(签名(取字形(字形)));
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
	const 所有候选 = 部件列表.map((件) => {
		const 单元 = 单元记录.get(件.id) ?? [];
		const 整根 = 查根(件, 必在小集合);
		// 准核心整件也须通过核心覆盖检查。单元本身都是合法核心根时，余笔用单笔即可。
		const 免枚举 =
			整根 &&
			(核心.has(整根) ||
				单元.every(({ strokes }) => {
					const 笔画 = strokes.map((p) => p - 1).sort((a, b) => a - b);
					return (
						(拆分公理 === "unit" || 笔顺块连通(件, 笔画)) &&
						核心.has(认同.get(笔形签名(件, 笔画)) ?? "")
					);
				}));
		const 候选 = 免枚举
			? [{ 笔画: 件.笔画列表.map((_, i) => i), 签名: 签名(件) }]
			: 取候选(件, 单元, 拆分公理).filter(保留候选);
		const 字根候选 = 候选.map(({ 笔画, 签名: k }) => ({
			笔画: 笔画.map((i) => i + 1),
			字根: [基本根名(件, 笔画, k) ?? k],
		}));
		const 原件 = {
			id: 件.id,
			单元,
			候选: 字根候选,
			拆分: 免枚举 ? [[0]] : 合法拆分(件.笔画数(), 字根候选),
		};
		if (件.id === 0x00464 || 件.id === 0x00547) {
			原件.拆分 = 原件.拆分.filter(
				(分) => !分.some((i) => 屏蔽签名.has(候选[i].签名)),
			);
		}
		if (
			!免枚举 &&
			!原件.拆分.some((分) => 分.every((i) => 核心.has(字根候选[i].字根[0])))
		)
			throw Error(`核心基本字根无法覆盖部件：${根名(件.id)}`);
		const 拆分 = 免枚举
			? 原件.拆分
			: 剪枝基本拆分(原件, 必在小集合, 同根数规则);
		for (const 分 of 拆分) for (const i of 分) 所需签名.add(候选[i].签名);

		// 扩展余笔不比较根数，必须在筛选字根前保留它们引用的认同类。
		const 扩展取法 = [];
		if (!整根 && 编码字形.has(件.id)) {
			const 必要根笔位 = 候选
				.filter(({ 签名 }) => 必在小集合.has(认同.get(签名) ?? ""))
				.map(({ 笔画 }) => 笔画);
			for (const 首 of 取候选(件, 单元, "仅保全单元")) {
				if (首.笔画.length === 件.笔画数()) continue;
				if (首.笔画[0] !== 0 && 首.笔画.at(-1) !== 件.笔画数() - 1) continue;
				if (!正根签名.has(首.签名)) continue;
				// 如「共」已有「廿」，不再取其中的「艹」为正根。
				if (
					必要根笔位.some(
						(笔位) =>
							笔位.length > 首.笔画.length &&
							首.笔画.every((p) => 笔位.includes(p)),
					)
				)
					continue;
				const 余笔位 = 取候选(件, 单元, "unit", 首.笔画).filter(保留候选);
				for (const 项 of 余笔位) 所需签名.add(项.签名);
				扩展取法.push({ 首, 余笔位 });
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
	const 未收录表 = new Map<
		string,
		{
			签名: string;
			件: 部件;
			笔画: number[];
			来源: number[];
			笔画名称: 笔画名称[];
		}
	>();
	for (const [k, 类] of 认同类) {
		if (认同.has(k)) continue;
		const id = 类.已有.length ? Math.min(...类.已有) : undefined;
		if (id !== undefined) {
			认同.set(k, 根名(id));
			continue;
		}
		未收录表.set(k, {
			签名: k,
			件: 类.件,
			笔画: 类.笔画,
			来源: [...类.来源],
			笔画名称: 类.笔画.map((i) => 类.件.笔画列表[i].feature),
		});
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
	// 生成声母归并与字根决策空间
	const 可声母归并 = new Set(
		[...必要字根].filter((名) => 键域表.get(名) !== "小集合"),
	);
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
	const 取自身锚点 = (名: string) =>
		new Set(取自身读音(名).map((音) => `声-${取声母(音)}`));
	const 声母归并 = new Map<string, { element: string }[]>();
	const 登记锚点 = (名: string, 锚点: Iterable<string>) => {
		if (!可声母归并.has(名)) return;
		const 已有 = 声母归并.get(名) ?? [];
		for (const element of [...new Set(锚点)].sort()) {
			if (!已有.some((项) => 项.element === element)) 已有.push({ element });
		}
		if (已有.length) 声母归并.set(名, 已有);
	};
	for (const 名 of 可声母归并) {
		const 锚点 = 取自身锚点(名);
		if (锚点.size) 登记锚点(名, 锚点);
	}
	// 强组提供候选锚点。折叠确定后，成字根只保留自身声母。
	for (const 组 of [...非字源强类, ...字源强类]) {
		const 组锚点 = new Set<string>();
		for (const 名 of 组) {
			for (const 锚 of 取自身锚点(名)) 组锚点.add(锚);
		}
		if (!组锚点.size) continue;
		for (const 名 of 组) 登记锚点(名, 组锚点);
	}

	const 字根 = new Map<string, 根>();
	for (const 名 of 基础笔画)
		字根.set(名, {
			名称: 名,
			落键: "小集合",
			核心: true,
			备选: false,
			空间: [确保存在(初始映射[名], 名)],
		});
	const 启用空间 = new Set([...必要字根, ...基础笔画]);
	for (const 名 of 备选) if (可落小集合.has(名)) 启用空间.add(名);
	for (const 名 of 启用空间) {
		if (基础笔画.has(名)) continue;
		const 落键 = 键域表.get(名) ?? "小集合";
		const 锚点 = 声母归并.get(名) ?? [];
		const 可选键 = 同笔集合.has(名) ? 同笔键 : 键域[落键];
		const 裸键 = [...可选键];
		字根.set(名, {
			名称: 名,
			落键,
			核心: 核心.has(名),
			...(准核心字根集.has(名) ? { 准核心: true } : {}),
			备选: !必要字根.has(名),
			空间: [...裸键, ...锚点],
		});
	}

	for (const 字 of 字列表)
		字.声母 = [
			...确保存在(字音.get(字.字), `字缺少读音：${字.字}`).keys(),
		].sort();
	// 提前按字频降序（同频保原序）冻结，保证 chars 与展示字列表顺序一致。
	字列表.sort((甲, 乙) => (字频.get(乙.字) ?? 0) - (字频.get(甲.字) ?? 0));
	// 必要根不能走读音路径，成字部件也不会进入可选根集合。
	const 根号 = (名: string) => 名.replace(/^字形-/, "");
	const 成字正根表 = new Map<string, { id: string; initial: string }>();
	const 成字拼音 = new Map<string, string>();
	for (const { 字, 字形 } of 读音部件) {
		const 形 = 取字形(字形);
		const 频数 = 确保存在(读音频数.get(字), `成字部件缺少读音：${字}`);
		const [pinyin] = [...频数].sort(
			([甲音, 甲频], [乙音, 乙频]) =>
				乙频 - 甲频 || Number(甲音 > 乙音) - Number(甲音 < 乙音),
		)[0];
		const 声 = 取声母(pinyin);
		const id = `成字-${格式化字形ID(字形)}-${字}`;
		成字拼音.set(id, pinyin);
		成字正根表.set(id, { id, initial: 声 });
		const k = 签名(形);
		const 同形 = 扩展根认同.get(k) ?? [];
		同形.push(id);
		扩展根认同.set(k, 同形);
	}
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
		if (!编码字形.has(件.id)) return undefined;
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
		for (const { 首, 余笔位 } of 扩展取法) {
			const 正根 = 扩展根认同.get(首.签名);
			if (!正根) continue;
			const 已取 = 首.笔画.map((p) => p + 1);
			const 余候选: 候选[] = [];
			for (const 项 of 余笔位) {
				const 名 = 基本根名(形, 项.笔画, 项.签名);
				if (名 && 可落小集合.has(名))
					余候选.push({ 笔画: 项.笔画.map((p) => p + 1), 字根: [名] });
			}
			for (const 分 of 合法拆分(形.笔画数(), 余候选, 已取)) {
				const 余 = 分.map((i) => 登记余根(余候选[i]));
				for (const 名 of 正根)
					拆法.push({ 正根: 根号(名), 正根笔画: 已取, 余根: 余 });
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

	const 禁用记录 = load(更新.禁用取法) ?? [];
	if (
		!Array.isArray(禁用记录) ||
		!禁用记录.every(
			(项) =>
				typeof 项 === "string" &&
				/^[0-9a-f]{5}\/[^/]+\/[1-9]\d*(,[1-9]\d*)*$/.test(项),
		)
	)
		throw Error("disabled-heads.yaml 应为部件/正根/笔位列表");
	const 禁用取法 = new Set<string>(禁用记录);
	const 核查取法 = new Map<string, 正根取法>();
	const 用到成字正根 = new Set<string>();
	const 求解扩展表: (求解扩展拆分[] | undefined)[] = 部件输入列表.map(
		(件, i) => {
			const 原始 = 原始扩展表[i];
			if (!原始) return undefined;
			const 求解列表: 求解扩展拆分[] = [];
			const 展示列表: 扩展拆法展示[] = [];
			const 已见 = new Set<string>();
			for (const 项 of 原始) {
				// 在求解项去重前按原笔位禁用，避免误删同声母或折叠后等价的其他取法。
				const 标识 = `${格式化字形ID(件.id)}/${项.正根}/${项.正根笔画.join(",")}`;
				const 禁用 = 禁用取法.has(标识);
				if (服务) {
					const 取法 = 核查取法.get(标识);
					if (取法) 取法.余拆.push(项.余根);
					else
						核查取法.set(标识, {
							标识,
							id: 件.id,
							正根: 项.正根,
							笔画: 项.正根笔画,
							余拆: [项.余根],
							禁用,
						});
				}
				if (禁用) continue;
				const rest = 项.余根.map((h) => 折叠主号(根号(件.候选[h].字根[0])));
				const 成字 = 成字正根表.get(项.正根);
				const 求解项: 求解扩展拆分 = 成字
					? { initial: 成字.initial, rest }
					: { root: 折叠主号(项.正根), rest };
				const 签 = `${扩展正根标识(求解项)}|${rest.join(",")}`;
				if (已见.has(签)) continue;
				已见.add(签);
				if (成字) 用到成字正根.add(成字.id);
				求解列表.push(求解项);
				展示列表.push(项);
			}
			件.扩展拆法 = 展示列表;
			return 求解列表.length ? 求解列表 : undefined;
		},
	);
	const 有效成字正根 = [...用到成字正根].map((id) =>
		确保存在(成字正根表.get(id), id),
	);

	// 组装求解输入（全英文字段，声明式精简结构，fold 已折叠到主根）
	const 键域映射: Record<keyof typeof 键域, 英文键域> = {
		小集合: "small",
		补集合: "complement",
		全集合: "full",
	};
	// 统计每个折叠主根在 chars 中的成字情况，以预标可作键名字根的唯一声母。
	const 主根成字 = new Map<string, 字输入[]>();
	for (const 字 of 字列表) {
		const 名 = 根名(字.字形);
		if (!字根.has(名)) continue;
		const 主 = 折叠主名(名);
		const 列 = 主根成字.get(主) ?? [];
		列.push(字);
		主根成字.set(主, 列);
	}
	// 在拆分、归并和成字统计完成后补入专用根，已有的通用根沿用原安排。
	const 通用根名 = new Set(字根.keys());
	for (const id of 专用正根.values()) {
		const 名 = 根名(id);
		if (字根.has(名)) continue;
		字根.set(名, {
			名称: 名,
			落键: "补集合",
			核心: false,
			备选: false,
			空间: [...补集合, ...[...取自身锚点(名)].map((element) => ({ element }))],
		});
	}
	const 求解字根列表: 求解字根[] = [];
	const 求解字根表 = new Map<string, 求解字根>();
	for (const 根 of 字根.values()) {
		if (折叠映射表.has(根.名称)) continue;
		const id = 根号(根.名称);
		const domain: 英文键域 = 同笔集合.has(根.名称)
			? "same_stroke"
			: 键域映射[根.落键];
		const 成员数 = 折叠成员表.get(根.名称)?.length ?? 1;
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
			const fixed_key = 根.空间[0];
			if (typeof fixed_key !== "string") throw Error(`单笔缺少固定键：${id}`);
			const shape_keys = 取形托键(fixed_key);
			const 项: 求解字根 = {
				id,
				domain,
				fixed_key,
				...(shape_keys.length ? { shape_keys } : {}),
			};
			求解字根列表.push(项);
			求解字根表.set(id, 项);
			continue;
		}
		const 允许池 =
			domain === "same_stroke"
				? 同笔键
				: domain === "small"
					? 小集合
					: domain === "complement"
						? 补集合
						: 全集合;
		const shape_keys = 取形托键(允许池);
		const 成字列 = 主根成字.get(根.名称) ?? [];
		const 韵母集 = new Set(
			成字列.flatMap(({ 字 }) =>
				[...确保存在(读音频数.get(字), 字).keys()].map(取主元音),
			),
		);
		if (成字列.length && (domain === "full" || domain === "complement")) {
			const 自身声母 = [...new Set(成字列.flatMap((字) => 字.声母))].sort();
			for (const 名 of 折叠成员表.get(根.名称) ?? [根.名称]) {
				const 成员 = 确保存在(字根.get(名), 名);
				成员.空间 = [
					...成员.空间.filter((项) => typeof 项 === "string"),
					...自身声母.map((声) => ({ element: `声-${声}` })),
				];
			}
		}
		const final_keys = [..."aoeiuv"].filter(
			(k) => 允许池.includes(k) && 韵母集.has(k),
		);
		const anchors = [
			...new Set(
				根.空间
					.filter(
						(a): a is { element: string } =>
							typeof a !== "string" && a.element.startsWith("声-"),
					)
					.map((a) => a.element.slice(2)),
			),
		].sort();
		let key_name_initial: string | undefined;
		if (domain === "complement" || domain === "full") {
			if (
				成字列.length === 1 &&
				根名(成字列[0].字形) === 根.名称 &&
				成字列[0].声母.length === 1 &&
				anchors.includes(成字列[0].声母[0])
			) {
				key_name_initial = 成字列[0].声母[0];
			}
		}
		const 项: 求解字根 = {
			id,
			domain,
			...(根.备选 ? { optional: true as const } : {}),
			...(成员数 > 1 ? { weight: 成员数 } : {}),
			...(anchors.length ? { anchors } : {}),
			...(final_keys.length ? { final_keys } : {}),
			...(shape_keys.length ? { shape_keys } : {}),
			...(key_name_initial !== undefined ? { key_name_initial } : {}),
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
	const components: 求解部件[] = 部件输入列表.map((件, i) => {
		const extended_splits = 求解扩展表[i];
		for (const h of 件.候选) {
			if (h.字根.length !== 1)
				throw Error(
					`候选应对应唯一字根：${格式化字形ID(件.id)} / ${h.笔画.join(",")}`,
				);
		}
		return {
			id: 格式化字形ID(件.id),
			...(extended_splits ? { extended_splits } : {}),
			splits: 件.拆分.map((分) =>
				分.map((h) => 折叠主号(根号(件.候选[h].字根[0]))),
			),
		};
	});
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
		extended_constraints: 扩展约束(components),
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
			const 形 = 确保存在(冻结.get(字.字形), `缺少冻结分部：${字.字}`);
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
	const 成字表 = new Map<string, typeof 输入.chars>();
	for (const 字 of 输入.chars) {
		if (!字.root) continue;
		const 列 = 成字表.get(字.root) ?? [];
		列.push(字);
		成字表.set(字.root, 列);
	}
	for (const 根 of 输入.roots) {
		const 成字 = 成字表.get(根.id);
		if (成字) {
			根.written = true;
			const 声母 = new Set(成字.flatMap((字) => 字.initials));
			if (根.anchors) 根.anchors = 根.anchors.filter((声) => 声母.has(声));
		}
		if (弱字根.has(根.id)) {
			根.weak = true;
			delete 根.key_name_initial;
		}
		if (
			根.key_name_initial !== undefined &&
			(成字?.length !== 1 ||
				成字[0].initials.length !== 1 ||
				成字[0].initials[0] !== 根.key_name_initial)
		)
			throw Error(`键名候选字根 ${根.id} 与对应成字声母不符`);
	}
	for (const 根 of 字根.values()) {
		const 用字 = 弱字根.get(根号(折叠主名(根.名称)));
		if (!用字) continue;
		根.弱字根用字 = 用字;
		根.空间 = 根.空间.filter(
			(项) => typeof 项 !== "string" || 小集合.includes(项),
		);
	}

	const 展示: 飞花展示数据 = {
		配置: structuredClone(方案),
		读音频数,
		同笔主根: [...同笔主根],
		折叠映射: Object.fromEntries(折叠映射表),
		折叠成员: Object.fromEntries(折叠成员表),
		字根: [...字根.values()],
		部件: 部件输入列表,
		复合体: [...冻结.values()],
		字: 字列表,
	};

	let 必选结果: ReturnType<typeof 分析小集合必选记忆成本> | undefined;
	const 取必选分析 = () => (必选结果 ??= 分析小集合必选记忆成本(输入));
	let 核查数据: ReturnType<typeof 生成核查数据> | undefined;
	const 编辑笔顺 = new Map<string, string>();
	const 输入必在小集合 = 固定键域字根(输入, "small");
	校验局部一致性(部件输入列表, 部件列表, 输入, 输入必在小集合);
	const 初始拆分 = 初始基本拆分(输入, 部件输入列表, 输入必在小集合);
	if (服务) {
		const 报告归并类表 = 记录
			.map((项) => ({
				...项,
				成员: 项.成员.filter((名) => 字根.has(名)),
			}))
			.filter((项) => 项.成员.length >= 2);
		const 报告图形 = new Map<number, 矢量图形数据>();
		for (const 形 of [...部件列表, ...分部列表])
			报告图形.set(
				形.id,
				是部件(形) ? 形.矢量图形 : 形.图形盒子.获取笔画列表(),
			);
		const 其他笔顺: Record<string, string> = {};
		const 登记笔顺 = (根: string) => {
			if (根.length === 1) return 根;
			const id = Number.parseInt(根, 16);
			const 笔画 = 报告图形.get(id) ?? 取字形(id).图形盒子.获取笔画列表();
			报告图形.set(id, 笔画);
			return 笔画.map((p) => 分类器[p.feature]).join("");
		};
		for (const 名 of 字根.keys()) {
			const 根 = 名.replace(/^字形-/, "");
			编辑笔顺.set(根, 登记笔顺(根));
		}
		// 原始登记还可能包含本轮未进入决策空间的字根。
		for (const { group } of 归并组) {
			for (const id of group) {
				if (编辑笔顺.has(id)) continue;
				其他笔顺[id] = 登记笔顺(id);
				编辑笔顺.set(id, 其他笔顺[id]);
			}
		}
		for (const id of Object.keys(形托表)) {
			if (编辑笔顺.has(id)) continue;
			其他笔顺[id] = 登记笔顺(id);
			编辑笔顺.set(id, 其他笔顺[id]);
		}
		const 初始拆分表 = 生成初始拆分表(输入, 字列表, 初始拆分, 输入必在小集合);
		if (!缓存.显示字库) {
			const 数据 = 显示配置(方案).data;
			const 覆盖 = new Map(共享字形);
			for (const 形 of 数据?.glyphs ?? []) 覆盖.set(形.id, 形);
			const 目标 = new Set(分部列表.map((形) => 形.id));
			for (const { from, to } of 数据?.glyph_algebra ?? []) {
				收集模式字形(from, 目标);
				收集模式字形(to, 目标);
			}
			缓存.显示字库 = new 字形库(限定字形(覆盖, 目标), 数据?.glyph_algebra);
		}
		const 显示字库 = 缓存.显示字库;
		const 复合体核查 = 汇总复合体(
			输入,
			字列表,
			输入必在小集合,
			初始拆分,
			分部列表,
			(形) => {
				// 临时分部仅存在于分析树，沿用其自身的笔画顺序。
				const 原形 = 字库.获取字形(形.id);
				const 显示形 = 原形 && 显示字库.获取字形(形.id);
				if (!显示形) return 形.图形盒子.获取笔画列表().map((_, i) => i);
				报告图形.set(形.id, 显示形.图形盒子.获取笔画列表());
				return 显示笔序(定位笔画(原形), 定位笔画(显示形));
			},
			初始分部,
			(形) => {
				if (!是部件(形)) return 根名(形.id);
				if (形.笔画数() === 1) return String(分类器[形.笔画列表[0].feature]);
				const 标识 = 签名(形);
				return 认同.get(标识) ?? 标识;
			},
			折叠映射表,
		);
		核查数据 = 生成核查数据(
			输入,
			取必选分析(),
			展示,
			报告图形,
			报告归并类表,
			{ 记录: 归并组, 版本: 配置版本(更新), 原因: 归并原因, 其他笔顺 },
			形托表,
			[...未收录表.values()],
			复合体核查,
			初始拆分表,
			缓存.路径,
			(名) => 签名(取根字形(名)),
			核查取法,
			[...成字正根表.values()],
			成字拼音,
		);
	}
	if (写出) {
		const 分析 = 取必选分析();
		const 可选根数 = 求解字根列表.filter((r) => r.optional).length;
		console.log(
			`小集合视觉根 ${分析.视觉根数 + 可选根数} 个（必要 ${分析.视觉根数}，可选 ${可选根数}）`,
		);
		console.log(
			`小集合必选最低记忆成本 ${分析.总成本}（${分析.视觉根数} 个视觉根），${补集合必选成本摘要(输入)}`,
		);
		保存输入(输入, 原文, 更新);
		console.log(
			`生成耗时 ${((performance.now() - 开始) / 1000).toFixed(2)} 秒，输出 ${默认输入}（${字列表.length} 字形，${部件列表.length} 部件，${求解字根列表.length} 字根，${有效成字正根.length} 个成字部件正根，${未收录表.size} 个待收录候选）`,
		);
	}
	return {
		输入,
		展示,
		取字根笔画: (id: number) => 取字形(id).图形盒子.获取笔画列表(),
		核查数据,
		归并组,
		形托表,
		编辑笔顺,
		禁用取法,
		核查取法,
		未收录: (签名: string) => 未收录表.has(签名),
		取待收录笔画: (签名: string) => {
			const 项 = 未收录表.get(签名);
			if (!项) throw Error("无效或已收录的字根候选");
			return 项.笔画.map((i) => 项.件.矢量图形[i]);
		},
		配置数据: () =>
			(缓存.配置数据 ??= 生成配置数据(
				共享字形,
				方案.data ?? {},
				字库,
				取字形,
				字列表,
			)),
	};
}

export function 重建飞花输入(目标: 飞花输入) {
	const 字频 = new Map(
		目标.chars.map(({ char, frequency }) => [char, frequency]),
	);
	const 结果 = 准备飞花(字频, false);
	if (!isDeepStrictEqual(结果.输入, 目标))
		throw Error("input.json 与当前方案配置不一致，请重新预处理");
	return 结果.展示;
}

function 查子图位置差异(
	字根: { 名称: string }[],
	取签名: (名: string) => string,
) {
	const 各组 = new Map<string, { 名称: string; 签名: string }[]>();
	for (const { 名称 } of 字根) {
		if (!名称.startsWith("字形-")) continue;
		const 签名 = 取签名(名称);
		const [笔名, 矩阵, 划分] = JSON.parse(签名);
		if (划分.length < 2) continue;
		const 组键 = JSON.stringify([笔名, 矩阵, 划分]);
		const 组 = 各组.get(组键) ?? [];
		组.push({ 名称, 签名 });
		各组.set(组键, 组);
	}
	const 对照: Record<string, string[]> = {};
	for (const 组 of 各组.values()) {
		for (const 根 of 组) {
			const 其他 = 组.filter((项) => 项.签名 !== 根.签名).map((项) => 项.名称);
			if (其他.length) 对照[根.名称] = 其他;
		}
	}
	return 对照;
}

export type 核查数据 = ReturnType<typeof 生成核查数据>;
function 生成核查数据(
	输入: 飞花输入,
	必选分析: ReturnType<typeof 分析小集合必选记忆成本>,
	展示: 飞花展示数据,
	报告图形: ReadonlyMap<number, 矢量图形数据>,
	归并类: 报告归并类[],
	归并编辑: {
		记录: 归并记录[];
		版本: string;
		原因: string[];
		其他笔顺: Record<string, string>;
	},
	形托表: Record<string, string[]>,
	未收录候选: {
		签名: string;
		件: 部件;
		笔画: number[];
		来源: number[];
		笔画名称: 笔画名称[];
	}[],
	复合体核查: ReturnType<typeof 汇总复合体>,
	初始拆分表: ReturnType<typeof 生成初始拆分表>,
	路径缓存: ReturnType<typeof 创建缓存>["路径"],
	取签名: (名: string) => string,
	核查取法: ReadonlyMap<string, 正根取法>,
	成字正根: readonly {
		id: string;
		initial: string;
	}[],
	成字拼音: ReadonlyMap<string, string>,
) {
	const 分类器 = 合并分类器();
	const 默认笔画 = Object.entries(分类器) as [笔画名称, number][];
	const 部件列表 = 展示.部件
		.map((件) => ({
			id: 格式化字形ID(件.id),
			笔画名称: 确保存在(报告图形.get(件.id), 根名(件.id)).map(
				(p) => p.feature,
			),
			件,
		}))
		.sort(比较笔画顺序)
		.map(({ 件, 笔画名称 }) => ({
			...件,
			笔顺: 笔画名称.map((名) => 分类器[名]).join(""),
		}));
	const 部件顺序 = new Map(部件列表.map((件, i) => [件.id, i]));
	const 扩展拆分 = [...核查取法.values()].sort(
		(a, b) => (部件顺序.get(a.id) ?? 0) - (部件顺序.get(b.id) ?? 0),
	);
	const 单笔名 = [1, 2, 3, 4, 5].map(
		(c) =>
			确保存在(
				默认笔画.find(([, v]) => v === c),
				"缺少单笔",
			)[0],
	);
	const 部件顺位 = new Map(部件列表.map((件, i) => [件.id, i]));
	const 字根列表 = 展示.字根
		.map((根) => ({
			id: 根.名称,
			笔画名称: 根.名称.startsWith("字形-")
				? 确保存在(
						报告图形.get(Number.parseInt(根.名称.slice(3), 16)),
						根.名称,
					).map((p) => p.feature)
				: [单笔名[Number(根.名称) - 1]],
			根,
		}))
		.sort(比较笔画顺序)
		.map(({ 根, 笔画名称 }) => ({
			...根,
			笔顺: 笔画名称.map((名) => 分类器[名]).join(""),
		}));
	const 未收录列表 = 未收录候选
		.map((项) => ({ id: 项.签名, 笔画名称: 项.笔画名称, 项 }))
		.sort(比较笔画顺序)
		.map(({ 项 }) => ({
			签名: 项.签名,
			部件: 项.件.id,
			笔画: 项.笔画.map((i) => i + 1),
			笔顺: 项.笔画名称.map((名) => 分类器[名]).join(""),
			路径: 生成笔画路径(项.笔画.map((i) => 项.件.矢量图形[i])),
			来源: [...项.来源].sort(
				(a, b) => (部件顺位.get(a) ?? Infinity) - (部件顺位.get(b) ?? Infinity),
			),
		}));
	const 字根顺位 = new Map(字根列表.map((根, i) => [根.名称, i]));
	const 顺位 = (名: string) =>
		确保存在(字根顺位.get(名), `归并类缺少字根：${名}`);

	const 边归并表 = new Map<
		string,
		{ id: number; 原因: string; 强?: boolean }[]
	>();
	for (const 类 of 归并类) {
		if (类.折叠) continue;
		const 映射 = [
			...new Set(类.成员.map((名) => 展示.折叠映射[名] ?? 名)),
		].sort();
		if (映射.length < 2) continue;
		const 签 = 映射.join(",");
		const 列 = 边归并表.get(签) ?? [];
		列.push({
			id: 类.id,
			原因: 类.原因,
			...(类.强 ? { 强: true } : {}),
		});
		边归并表.set(签, 列);
	}
	const 小集合必选成本 = {
		...必选分析,
		补集合摘要: 补集合必选成本摘要(输入),
		分组: 必选分析.分组
			.map((组) => {
				const 视觉点 = 组.视觉点
					.map((名称) => ({
						名称,
						成员: [...(展示.折叠成员[名称] ?? [名称])].sort(
							(a, b) => 顺位(a) - 顺位(b),
						),
					}))
					.sort((a, b) => 顺位(a.成员[0]) - 顺位(b.成员[0]));
				const 关联组 = Array.from(边归并表, ([签, 归并组]) => ({
					归并组,
					视觉根: 签
						.split(",")
						.filter((r) => 组.视觉点.includes(r))
						.sort((a, b) => 顺位(a) - 顺位(b)),
				}))
					.filter((项) => 项.视觉根.length >= 2)
					.sort(
						(a, b) =>
							b.视觉根.length - a.视觉根.length ||
							(a.归并组[0]?.id ?? Infinity) - (b.归并组[0]?.id ?? Infinity),
					);
				return { ...组, 视觉点, 关联组 };
			})
			.sort((a, b) => {
				const 档 = (项: typeof a) =>
					项.关联组.length > 1
						? 0
						: 项.固定单笔
							? 3
							: 项.关联组.length === 0
								? 1
								: 2;
				return (
					档(a) - 档(b) ||
					b.成本 - a.成本 ||
					(档(a) === 0 ? b.视觉点.length - a.视觉点.length : 0) ||
					顺位(a.视觉点[0].成员[0]) - 顺位(b.视觉点[0].成员[0])
				);
			}),
	};
	const 数据 = {
		部件: 部件列表,
		扩展拆分,
		正根读音: Object.fromEntries(
			成字正根.map(({ id, initial }) => [
				id,
				{
					拼音: 成字拼音.get(id) ?? "",
					键: initial === "0" ? "零声母键" : (默认声键[initial] ?? initial),
				},
			]),
		),
		复合体: 复合体核查.核查列表,
		字: 展示.字,
		键域,
		字根: 字根列表,
		小集合必选成本,
		形托编辑: { 记录: 形托表 },
		未收录: 未收录列表,
		子图位置差异: 查子图位置差异(字根列表, 取签名),
		归并编辑,
		归并类: 归并类.map((类) => ({
			...类,
			成员: [...类.成员].sort((a, b) => 顺位(a) - 顺位(b)),
		})),
		图形: [...报告图形].map(([id, 笔画]) => {
			// 只有原笔画对象和次序都没变才复用路径。
			const 旧 = 路径缓存.get(id);
			if (
				旧 &&
				旧.笔画.length === 笔画.length &&
				旧.笔画.every((p, i) => p === 笔画[i])
			)
				return { id, 路径: 旧.路径 };
			const 路径 = 生成笔画路径(笔画);
			路径缓存.set(id, { 笔画, 路径 });
			return { id, 路径 };
		}),
		跳取: 复合体核查.列表,
		跳取基线: { 字数: 复合体核查.基线字数, 必在小集合: 复合体核查.必在小集合 },
		初始拆分表,
	};
	return { ...数据, 配色: 基本拆分配色 };
}

function 配置版本(原文: 配置原文) {
	return createHash("sha256")
		.update(String(共享数据.length))
		.update("\0")
		.update(原文.归并)
		.update("\0")
		.update(原文.形托)
		.update("\0")
		.update(原文.单元)
		.update("\0")
		.update(原文.禁用取法)
		.digest("hex");
}

// 校验和序列化完成后才替换文件。最后发布输入，失败时还原已更新的登记。
function 保存输入(输入: 飞花输入, 原文: 配置原文, 更新: 配置原文) {
	mkdirSync(输出目录, { recursive: true });
	const 目标 = 默认输入;
	const 临时 = `${目标}.${process.pid}.tmp`;
	const 锁 = new URL("../common/rules.lock", import.meta.url);
	const 变更 = (
		[
			["归并", 归并文件],
			["形托", 形托文件],
			["禁用取法", 禁用取法文件],
		] as const
	).filter(([键]) => 更新[键] !== 原文[键]);
	const 替换 = (文件: URL, 内容: string) => {
		const 暂存 = new URL(`${文件.href}.${process.pid}.tmp`);
		try {
			writeFileSync(暂存, 内容, { flag: "wx" });
			renameSync(暂存, 文件);
		} finally {
			rmSync(暂存, { force: true });
		}
	};
	mkdirSync(锁);
	let 已写 = 0;
	try {
		writeFileSync(临时, JSON.stringify(输入), { flag: "wx" });
		if (!isDeepStrictEqual(读取配置(), 原文))
			throw Error("配置已变更，请刷新后重试");
		for (const [键, 文件] of 变更) {
			替换(文件, 更新[键]);
			已写++;
		}
		renameSync(临时, 目标);
	} catch (错误) {
		for (const [键, 文件] of 变更.slice(0, 已写)) {
			替换(文件, 原文[键]);
		}
		throw 错误;
	} finally {
		rmSync(临时, { force: true });
		rmdirSync(锁);
	}
}

async function 启动服务(
	端口: number,
	打开: boolean,
	生成: (
		原文: 配置原文,
		更新: 配置原文,
		预演缓存?: ReturnType<typeof 创建缓存>,
	) => ReturnType<typeof 准备飞花>,
	重载: (缓存: ReturnType<typeof 创建缓存>) => void,
) {
	const { 启动编辑器 } = await import("../common/editor.ts");
	let 当前 = 读取配置();
	function 重建(原文: 配置原文, 更新 = { ...原文 }) {
		const 结果 = 生成(原文, 更新);
		当前 = 更新;
		return 结果;
	}
	let 结果 = 重建(当前);
	let 收录中 = false;
	const { 创建后处理接口 } = await import("./export-api.ts");
	const 后处理 = 创建后处理接口(输出目录);
	const { 前沿接口 } = await import("./frontier-api.ts");
	await 启动编辑器("feihua", 端口, 打开, async (请求, 响应, 路径) => {
		try {
			if (请求.method === "GET" && (路径 === "/data" || 路径 === "/config")) {
				const 原文 = 读取配置();
				if (!isDeepStrictEqual(原文, 当前)) 结果 = 重建(原文);
				if (路径 === "/config")
					return 响应
						.writeHead(200, { "Content-Type": "application/json" })
						.end(JSON.stringify(结果.配置数据()));
				return 响应
					.writeHead(200, { "Content-Type": "application/json" })
					.end(JSON.stringify(结果.核查数据));
			}
			if (
				请求.method === "GET" &&
				(路径 === "/frontier" || 路径.startsWith("/frontier/"))
			)
				return await 前沿接口(响应, 路径);
			if (请求.method === "GET" && 路径.startsWith("/exports/"))
				return 后处理.下载(路径.slice(9), 响应);
			if (
				请求.method !== "POST" ||
				(路径 !== "/save" && 路径 !== "/postprocess" && 路径 !== "/frontier")
			)
				return 响应.writeHead(404).end();
			let 正文 = "";
			请求.setEncoding("utf8");
			for await (const 块 of 请求) {
				正文 += 块;
				if (正文.length > (路径 === "/postprocess" ? 2_000_000 : 65536))
					return 响应.writeHead(413).end();
			}
			const 操作 = JSON.parse(正文);
			if (路径 === "/frontier")
				return await 前沿接口(响应, 路径, 操作.版本 ?? "");
			const { 版本, id, 禁用, 归并, 形托, 添加, 取法 } = 操作;
			if (后处理.运行中)
				return 响应.writeHead(409).end("正在生成报告，请稍后重试。");
			if (收录中) return 响应.writeHead(409).end("正在收录字根，请稍后重试。");
			if (版本 !== 配置版本(当前) || !isDeepStrictEqual(读取配置(), 当前))
				return 响应.writeHead(409).end("配置已变更，请刷新核查页后重试。");
			if (路径 === "/postprocess") {
				await 后处理.生成(操作);
				return 响应.writeHead(204).end();
			}
			const 更新 = { ...当前 };
			let 序号 = id;
			if (typeof 添加 === "string") {
				const 笔画 = 结果.取待收录笔画(添加);
				收录中 = true;
				try {
					let 预演编号: number | undefined;
					let 预演缓存: ReturnType<typeof 创建缓存> | undefined;
					const 部件数据 = await 收录字根(
						笔画,
						(形) =>
							笔形签名(
								new 部件(形),
								形.strokes.map((_, i) => i),
							) === 添加,
						(形) => {
							if (共享字形.has(形.id))
								throw Error("本地已存在该编号，请检查字库及方案覆盖。");
							预演编号 = 形.id;
							预演缓存 = 创建缓存([...共享数据, 形]);
							const 预演 = 生成(当前, 当前, 预演缓存);
							if (预演.未收录(添加)) throw Error("候选未能匹配新部件");
							if (!isDeepStrictEqual(读取配置(), 更新))
								throw Error("配置已变更，请刷新重试。");
						},
					);
					序号 = 格式化字形ID(部件数据.id);
					共享数据.push(部件数据);
					共享字形.set(部件数据.id, 部件数据);
					重载(预演编号 === 部件数据.id && 预演缓存 ? 预演缓存 : 创建缓存());
					try {
						结果 = 重建(读取配置());
					} catch (错误) {
						throw Error(
							`字根 ${序号} 已同步，报告重建失败，请重启服务：${错误}`,
						);
					}
					return 响应
						.writeHead(200, { "Content-Type": "application/json" })
						.end(JSON.stringify(序号));
				} finally {
					收录中 = false;
				}
			} else if (取法 !== undefined) {
				const 项 = 结果.核查取法.get(取法);
				if (!项 || typeof 禁用 !== "boolean" || 项.禁用 === 禁用)
					throw Error("无效的正根取法或禁用状态");
				const 列表 = new Set(结果.禁用取法);
				if (禁用) 列表.add(取法);
				else 列表.delete(取法);
				更新.禁用取法 = dump([...列表].sort());
				序号 = 格式化字形ID(项.id);
			} else if (形托 !== undefined) {
				const 修改 = 修改形托记录(结果.形托表, id, 形托, 结果.编辑笔顺);
				更新.形托 = 修改.形托;
				序号 = 修改.id;
			} else {
				const 修改 = 修改归并记录(结果.归并组, id, 归并, 结果.编辑笔顺);
				更新.归并 = 修改.归并;
				序号 = 修改.序号;
			}
			结果 = 重建(当前, 更新);
			响应
				.writeHead(200, { "Content-Type": "application/json" })
				.end(JSON.stringify(序号));
		} catch (错误) {
			响应
				.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" })
				.end(错误 instanceof Error ? 错误.message : String(错误));
		}
	});
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
	const { values } = parseArgs({
		options: {
			cli: { type: "boolean" },
			"no-open": { type: "boolean" },
			port: { type: "string", default: "4185" },
			axiom: { type: "string", default: 默认拆分公理 },
			"tie-break": { type: "string" },
			help: { type: "boolean", short: "h" },
		},
	});
	if (values.help) {
		console.log(
			"用法：bun run feihua [--cli | --port 4185 --no-open] [--axiom connected|unit] [--tie-break continuous-first|large-first|random]\n默认启动本地服务并打开核查页。--cli 仅生成 feihua/output/input.json。",
		);
	} else {
		if (values.axiom !== "connected" && values.axiom !== "unit")
			throw Error("--axiom 必须是 connected 或 unit");
		const 同根数规则 = values["tie-break"];
		if (
			同根数规则 !== undefined &&
			同根数规则 !== "continuous-first" &&
			同根数规则 !== "random" &&
			同根数规则 !== "large-first"
		)
			throw Error("--tie-break 必须是 continuous-first、large-first 或 random");
		const 端口 = Number(values.port);
		if (!Number.isInteger(端口) || 端口 < 1 || 端口 > 65535)
			throw Error("无效端口");
		const 开始 = performance.now();
		const 下载 = 下载字频();
		let 缓存 = 创建缓存();
		const 字频 = await 下载;
		console.log(
			`初始化耗时 ${((performance.now() - 开始) / 1000).toFixed(2)} 秒`,
		);
		const 参数 = {
			拆分公理: values.axiom,
			同根数规则,
		} as const;
		if (values.cli) 准备飞花(字频, true, { ...参数, 缓存 });
		else
			await 启动服务(
				端口,
				!values["no-open"],
				(原文, 更新, 预演缓存) =>
					准备飞花(字频, !预演缓存, {
						...参数,
						缓存: 预演缓存 ?? 缓存,
						原文,
						更新,
						服务: true,
					}),
				(新缓存) => {
					缓存 = 新缓存;
				},
			);
	}
}
