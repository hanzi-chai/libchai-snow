import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
	type 字形 as 字库字形,
	type 部件 as 字库部件,
	字集过滤查找表,
	应用拼写运算,
	type 拼写运算,
	拼写运算查找表,
	是部件,
	格式化字形ID,
	获取原始词典,
	获取字库,
} from "hanzi-chai";
import { 笔形签名 } from "../scripts/glyphs.ts";
import {
	基础根,
	type 字形,
	type 数据,
	type 读音,
	韵母归并组,
} from "./score.ts";

// 沿用 hanzi-chai/examples/snow4.yaml 的「声母四分」及其固定键位。
const 声母四分: 拼写运算 = [
	{ type: "xform", from: "^[nm]g[0-9]$", to: "零开" },
	{ type: "xform", from: "^([bpmfdtnlgkhjqxzcsr]h?|yu?|[aoew]).+$", to: "$1" },
	{ type: "xform", from: "^w$", to: "零合" },
	{ type: "xform", from: "^y$", to: "零齐" },
	{ type: "xform", from: "^yu$", to: "零撮" },
	{ type: "xform", from: "^[aoe]$", to: "零开" },
];
const 固定声键: 数据["initials"] = [
	...[..."bpmfdtnlgkhjqxzcsr"].map((声): [string, string] => [声, 声]),
	["zh", "w"],
	["ch", "y"],
	["sh", "v"],
	["零开", "r"],
	["零合", "s"],
	["零齐", "f"],
	["零撮", "k"],
];

function 分析拼音(拼音: string) {
	const 音节 = 拼音
		.trim()
		.toLowerCase()
		.replaceAll("u:", "v")
		.replaceAll("ü", "v");
	if (!/^[a-zê]+[0-5]$/u.test(音节)) throw Error(`无法分析带调拼音：${拼音}`);
	const 声 = 应用拼写运算(声母四分, 音节);
	const 韵 = 应用拼写运算(拼写运算查找表.韵母, 音节);
	const 调 = Number(应用拼写运算(拼写运算查找表.声调, 音节));
	if (!/^[a-zê]+$/u.test(韵)) throw Error(`无法分析韵母：${拼音}`);
	return [声, 韵, (调 || 5) - 1] as const;
}

export function 读取二拼字库() {
	return 获取字库({
		version: "0.3",
		source: null,
		form: { alphabet: "", mapping: {} },
		encoder: { max_length: 5, sources: {}, conditions: {} },
		data: { character_set: "minimal", glyph_sources: ["G"] },
	});
}

export function 准备二拼(字库 = 读取二拼字库()): 数据 {
	const 部件列表 = Array.from(字库.字形迭代器(), ([, 形]) => 形)
		.filter(是部件)
		.sort((a, b) => a.id - b.id);
	const 部件索引 = new Map(部件列表.map((件, i) => [件.id, i]));
	const 字根 = [...基础根];
	const 签名索引 = new Map<string, number>();
	const 区间字根 = (件: 字库部件, 起: number, 长: number) => {
		if (长 === 1) return Number(件.标准笔顺[起]) - 1;
		const 签名 = 笔形签名(
			件,
			Array.from({ length: 长 }, (_, i) => 起 + i),
		);
		const 已有 = 签名索引.get(签名);
		if (已有 !== undefined) return 已有;
		const 名 = 件.获取名称();
		const 根 = 字根.length;
		字根.push(长 === 件.笔画数() ? 名 : `${名}:${起 + 1}-${起 + 长}`);
		签名索引.set(签名, 根);
		return 根;
	};
	// 优先使用已有完整部件作为认同类的代表，剩余类以首个出现区间命名。
	const 整根 = 部件列表.map((件) => 区间字根(件, 0, 件.笔画数()));
	const 部件 = 部件列表.map((件, i) => ({
		id: 格式化字形ID(件.id),
		strokes: 件.标准笔顺,
		candidates: Array.from({ length: 件.笔画数() }, (_, 起) =>
			Array.from({ length: 件.笔画数() - 起 }, (_, i长) =>
				i长 + 1 === 件.笔画数() ? 整根[i] : 区间字根(件, 起, i长 + 1),
			),
		),
	}));

	const 展开部件 = (形: 字库字形): number[] => {
		if (!是部件(形)) return 形.部分列表.flatMap(展开部件);
		const 件 = 部件索引.get(形.id);
		if (件 === undefined) throw Error(`缺少部件 ${形.获取名称()}`);
		return [件];
	};
	const 冻结字形 = (形: 字库字形): 字形 => {
		const id = 格式化字形ID(形.id);
		if (是部件(形)) return { id, operator: "component", parts: [展开部件(形)] };
		const operator = 形.结构描述字符;
		if (operator === "⿰" || operator === "⿲") {
			const parts = 形.部分列表.map(展开部件);
			return operator === "⿰"
				? { id, operator, parts, left_component: 是部件(形.部分列表[0]) }
				: { id, operator, parts };
		}
		return { id, operator, parts: [展开部件(形)] };
	};
	const 字表 = new Map<string, { 字形: 字形[]; 拼音: Set<string> }>();
	for (const [, 记录] of 字库) {
		if (!字集过滤查找表.minimal(记录.character, 记录)) continue;
		const 字 = 记录.character.获取名称();
		const 字形 = 记录.final_glyphs.map(({ id }) => {
			const 形 = 字库.获取字形(id);
			if (!形) throw Error(`字 ${字} 缺少字形 ${格式化字形ID(id)}`);
			return 冻结字形(形);
		});
		if (!字形.length) throw Error(`字 ${字} 缺少选定来源字形`);
		字表.set(字, { 字形, 拼音: new Set() });
	}
	for (const { 词, 拼音 } of 获取原始词典()) {
		const 记录 = 字表.get(词);
		if (记录 && 拼音.length === 1 && 拼音[0].trim())
			记录.拼音.add(拼音[0].trim());
	}
	const 声母 = new Map(固定声键.map(([声], i) => [声, i]));
	const 韵母组索引 = new Map<string, number>();
	const finals: string[][] = [];
	const 取韵母组号 = (韵: string) => {
		const 组 = 韵母归并组(韵);
		const 已有 = 韵母组索引.get(组[0]);
		if (已有 !== undefined) return 已有;
		const 序号 = finals.length;
		韵母组索引.set(组[0], 序号);
		finals.push([...组]);
		return 序号;
	};
	const chars = Array.from(字表, ([text, { 字形, 拼音 }]) => {
		if (!拼音.size) throw Error(`字 ${text} 缺少单音节读音`);
		const readings = [...拼音].sort().map((音): 读音 => {
			const [声, 韵, 调] = 分析拼音(音);
			const 声序 = 声母.get(声);
			if (声序 === undefined) throw Error(`拼音 ${音} 的声母 ${声} 缺少固定键`);
			return [声序, 取韵母组号(韵), 调, 音];
		});
		return { text, glyphs: 字形, readings };
	});
	return {
		version: 4,
		initials: 固定声键,
		finals,
		roots: 字根,
		components: 部件,
		chars,
	};
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	const { values } = parseArgs({
		options: { output: { type: "string", default: "output/snow2/input.json" } },
	});
	const 数据 = 准备二拼();
	mkdirSync(dirname(values.output), { recursive: true });
	writeFileSync(values.output, `${JSON.stringify(数据)}\n`);
	const 引用部件 = new Set(
		数据.chars.flatMap((字) => 字.glyphs.flatMap((形) => 形.parts.flat())),
	);
	console.log(
		`输出 ${values.output}，${数据.chars.length} 字、${数据.roots.length} 个候选字根。全库 ${数据.components.length} 个部件，minimal 引用 ${引用部件.size} 个。`,
	);
}
