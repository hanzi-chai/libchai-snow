import {
	type 基本字形数据,
	type 字库,
	type 字形,
	字形库,
	type 数据配置,
	是部件,
	格式化字形ID,
	type 模式,
	生成笔画路径,
} from "hanzi-chai";
import { 定位笔画, 确保存在 } from "./glyphs.ts";

const 码 = 格式化字形ID;

export function 收集模式字形(模式: 模式, 集合: Set<number>) {
	if (typeof 模式 === "number") 集合.add(模式);
	else if ("references" in 模式)
		for (const 子 of 模式.references) 收集模式字形(子, 集合);
	else for (const id of 模式.id_set ?? []) 集合.add(id);
}

export function 限定字形(
	字形表: Map<number, 基本字形数据>,
	目标: Iterable<number>,
) {
	const 所需 = new Set<number>();
	const 查找 = (id: number) => {
		const 形 = 字形表.get(id);
		if (!形 || 所需.has(id)) return;
		所需.add(id);
		for (const 引用 of 形.references ?? []) 查找(引用.id);
	};
	for (const id of 目标) 查找(id);
	return [...字形表.values()].filter(({ id }) => 所需.has(id));
}

function 模式文本(形: 模式): string {
	if (typeof 形 === "number") return 码(形);
	if ("references" in 形) {
		const { operator } = 形;
		const 结构 =
			typeof operator === "string" ? operator : `运算符 ${operator.variable}`;
		return `${结构}(${形.references.map(模式文本).join("、")})`;
	}
	return `$${形.variable}${形.id_set ? ` [${形.id_set.map(码).join("、")}]` : ""}`;
}

type 对照项 = { id: string; 标题: string; 图: ReturnType<typeof 字形图>[] };
type 条目 = { 标题: string; 说明: string; 对照?: 对照项[] };
function 字形图(阶段: string, 形?: 字形, 结构 = "") {
	if (!形) return { 阶段 };
	const 色序: number[] = [];
	for (const [i, 子] of 定位笔画(形).子项.entries())
		for (const 笔 of 子.笔画) 色序[笔] = i;
	return {
		阶段,
		结构,
		笔顺: 形.标准笔顺,
		路径: 生成笔画路径(形.图形盒子.获取笔画列表()),
		色序,
	};
}
function 分区(字段: string, 标题: string, 条目: 条目[], 说明 = "") {
	return { 字段, 标题, 条目, 说明 };
}
export type 配置数据 = ReturnType<typeof 生成配置数据>;
export function 生成配置数据(
	共享字形: Map<number, 基本字形数据>,
	数据: 数据配置,
	选用字库: 字库,
	取分析字形: (id: number) => 字形,
	字列表: readonly { 字: string; 字形: number }[],
) {
	const 覆盖配置 = 数据.glyphs ?? [];
	const 运算配置 = 数据.glyph_algebra ?? [];
	const 融合配置 = Array.isArray(数据.fusion) ? 数据.fusion : [];
	const 覆盖 = new Map([
		...共享字形,
		...覆盖配置.map((形) => [形.id, 形] as const),
	]);
	const 名称表 = new Map<number, Set<string>>();
	for (const { 字, 字形 } of 字列表) {
		const 名称 = 名称表.get(字形) ?? new Set();
		名称.add(字);
		名称表.set(字形, 名称);
	}
	const 标题 = (id: number) => {
		const 字 = [...(名称表.get(id) ?? [])].join("、");
		const 名 = 字 || 覆盖.get(id)?.name;
		return [名, 码(id)].filter(Boolean).join(" / ");
	};

	// 操作前后使用同一套字形运算。范围包含方案字集、覆盖和融合目标及其依赖。
	const 目标 = new Set([
		...名称表.keys(),
		...覆盖配置.map(({ id }) => id),
		...融合配置,
	]);
	for (const { from, to } of 运算配置) {
		收集模式字形(from, 目标);
		收集模式字形(to, 目标);
	}
	const 覆盖前 = new 字形库(
		限定字形(
			共享字形,
			覆盖配置.map(({ id }) => id),
		),
	);
	const 范围 = 限定字形(覆盖, 目标);
	let 前阶段 = new 字形库(范围);
	const 结构描述 = (形: 字形): string =>
		是部件(形)
			? "部件"
			: `${形.结构描述字符}(${形.部分列表.map((子) => (覆盖.has(子.id) ? 码(子.id) : 结构描述(子))).join("、")})`;

	function 对照(
		id: number,
		一: string,
		二: string,
		前: 字形 | undefined,
		后: 字形,
	) {
		return {
			id: 码(id),
			标题: 标题(id),
			图: [字形图(一, 前, 前 && 结构描述(前)), 字形图(二, 后, 结构描述(后))],
		};
	}
	const 覆盖条目 = 覆盖配置.map((配置) => {
		const { id } = 配置;
		const 前 = 覆盖前.获取字形(id);
		const 后 = 确保存在(前阶段.获取字形(id), `覆盖后缺少字形 ${码(id)}`);

		return {
			标题: 标题(id),
			说明: 前 ? "覆盖" : "新增",
			对照: [对照(id, "共享字库", "加载字形配置后", 前, 后)],
		};
	});
	const 运算条目 = 运算配置.map((运算, i) => {
		const 后阶段 = new 字形库(范围, 运算配置.slice(0, i + 1));
		const 变更: 对照项[] = [];
		for (const { id } of 范围) {
			const 前 = 确保存在(前阶段.获取字形(id), `运算前缺少字形 ${码(id)}`);
			const 后 = 确保存在(后阶段.获取字形(id), `运算后缺少字形 ${码(id)}`);
			if (结构描述(前) === 结构描述(后)) continue;

			变更.push(对照(id, "应用本条前", "应用本条后", 前, 后));
		}
		前阶段 = 后阶段;
		return {
			标题: `规则 ${i + 1}`,
			说明: `${模式文本(运算.from)} → ${模式文本(运算.to)} · 结构改写 ${变更.length} 个字形`,
			对照: 变更,
		};
	});
	const 融合条目 = 融合配置.map((id) => {
		const 前 = 确保存在(选用字库.获取字形(id), `融合前缺少字形 ${码(id)}`);
		const 后 = 取分析字形(id);

		return {
			标题: 标题(id),
			说明: 是部件(前) ? "原字形已是部件。" : "按整个字形枚举部件拆分。",
			对照: [对照(id, "应用字形运算后", "融合分析后", 前, 后)],
		};
	});
	const 来源计数 = new Map<string, number>();
	const 选用字符 = new Set(字列表.map(({ 字 }) => 字));
	let 回退数 = 0;
	for (const [, 记录] of 选用字库) {
		if (!选用字符.has(记录.character.获取名称())) continue;
		const 来源 = new Set(
			记录.final_extended_glyphs.map(({ source }) => source),
		);
		for (const 名 of 来源) {
			const 键 = 名 ?? "不分来源";
			来源计数.set(键, (来源计数.get(键) ?? 0) + 1);
		}
		if (
			![...来源].some(
				(名) => 名 === undefined || 数据.glyph_sources?.includes(名),
			)
		)
			回退数++;
	}

	const 字集设置 = {
		标题: 数据.character_set ?? "默认字集",
		说明: `纳入 ${选用字符.size} 字、${字列表.length} 条字形记录。`,
	};
	const 来源设置 = {
		标题: `选定来源 ${(数据.glyph_sources ?? ["G"]).join("、")}`,
		说明: [
			...[...来源计数]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([名, 数]) => `${名} ${数} 字`),
			`${回退数} 字使用缺省来源`,
		].join(" · "),
	};
	return [
		分区("character_set", "字集", [字集设置]),
		分区("glyph_sources", "字形来源", [来源设置]),
		分区(
			"glyphs",
			"新增与覆盖",
			覆盖条目,
			"左右并排对照共享字库与加载字形配置后的效果。",
		),
		分区(
			"glyph_algebra",
			"字形运算",
			运算条目,
			"按配置顺序对照每条规则应用前后的局部结构，范围包括方案字集及其依赖、覆盖和融合目标。",
		),
		分区(
			"fusion",
			"部件融合",
			融合条目,
			"颜色区分融合前的各分部。融合后沿用原笔顺，按整个字形分析。",
		),
	];
}
