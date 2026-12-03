import { readFileSync } from "node:fs";

export function 比较笔画顺序(
	甲: { id: string; 笔画名称: readonly string[] },
	乙: { id: string; 笔画名称: readonly string[] },
	笔画顺位?: ReadonlyMap<string, number>,
): number {
	const 笔数差 = 甲.笔画名称.length - 乙.笔画名称.length;
	if (笔数差) return 笔数差;
	for (const [位置, 笔] of 甲.笔画名称.entries()) {
		const 对方 = 乙.笔画名称[位置];
		if (笔 === 对方) continue;
		const 顺位差 =
			(笔画顺位?.get(笔) ?? Infinity) - (笔画顺位?.get(对方) ?? Infinity);
		return 顺位差 || (笔 < 对方 ? -1 : 1);
	}
	return 甲.id.localeCompare(乙.id);
}

type 复合体候选 = { id: string; 正部: number; 余部: string };

export function 生成精简集(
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

	// 每个复合体连接一个正部和一个余部。沿增广路调整配对，求最大匹配。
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

	// 最大匹配加上每个未匹配顶点的一条边，得到最小边覆盖。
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

export type 报告元素 = {
	label: string;
	name: string;
	key: string;
	colorRole: string;
};
export type 报告字形 = {
	id: string;
	名称: string;
	别名: string[];
	minimal: string[];
	类别: "部件" | "复合体";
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
		元素: 报告元素[];
		重码同组: string[];
	}[];
};
export type 报告 = {
	版本: 1;
	来源: string;
	指标: {
		重码: number;
		小集合组数: number;
		补集合例外组数: number;
		分数: number;
	};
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

const 报告配色 = {
	initial: "#526077",
	component1: "#527e00",
	component2: "#1559d4",
	component3: "#9c3489",
	positive: "#c13e32",
	remainder1: "#527e00",
	remainder2: "#1559d4",
};

export const 基本拆分配色 = [
	报告配色.component1,
	报告配色.component2,
	报告配色.component3,
	"#bc6100",
	"#c13e32",
	"#405365",
	"#8a6800",
];

export function 生成报告(数据: 报告): string {
	const 模板 = readFileSync(new URL("./report.html", import.meta.url), "utf8");
	return 模板
		.replace('"{{data}}"', () =>
			JSON.stringify(数据).replaceAll("<", "\\u003c"),
		)
		.replace('"{{palette}}"', () => JSON.stringify(报告配色))
		.replace('"{{split-palette}}"', () => JSON.stringify(基本拆分配色));
}
