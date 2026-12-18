import {
	type 字形,
	拓扑,
	是部件,
	type 笔画名称,
	type 部件,
	默认分类器,
	默认退化配置,
} from "hanzi-chai";

export function 确保存在<T>(值: T | undefined | null, 说明: string): T {
	if (值 === undefined || 值 === null) throw Error(说明);
	return 值;
}

const 笔画顺位 = new Map(Object.keys(默认分类器).map((名, i) => [名, i]));
type 笔画排序项 = { id: string; 笔画名称: readonly 笔画名称[] };

// 报告先比较完整的五类笔顺，不能让同类内的笔名差异盖过后面的类别差异。
export function 比较笔画顺序(甲: 笔画排序项, 乙: 笔画排序项): number {
	if (甲.笔画名称.length === 乙.笔画名称.length) {
		for (let i = 0; i < 甲.笔画名称.length; i++) {
			const 差 = 默认分类器[甲.笔画名称[i]] - 默认分类器[乙.笔画名称[i]];
			if (差) return 差;
		}
	}
	return 比较原笔顺(甲, 乙);
}

export function 比较原笔顺(甲: 笔画排序项, 乙: 笔画排序项): number {
	if (甲.笔画名称.length !== 乙.笔画名称.length)
		return 甲.笔画名称.length - 乙.笔画名称.length;
	for (let i = 0; i < 甲.笔画名称.length; i++) {
		const [a, b] = [甲.笔画名称[i], 乙.笔画名称[i]];
		if (a !== b)
			return 确保存在(笔画顺位.get(a), a) - 确保存在(笔画顺位.get(b), b);
	}
	return 甲.id.localeCompare(乙.id);
}

export function 笔形签名(
	件: 部件,
	索引: number[],
	退化笔名 = 默认退化配置.feature,
): string {
	const 笔形 = 索引.map((i) => 件.笔画列表[i]);
	const 笔名 = 笔形.map((p) => 退化笔名?.[p.feature] ?? p.feature);
	const 矩阵 = 索引.map((i) => 索引.map((j) => 件.拓扑.新关系矩阵[i][j]));
	const 划分 = 拓扑.划分连通子图(矩阵);
	return JSON.stringify([笔名, 矩阵, 划分, 拓扑.计算子图关系(划分, 笔形)]);
}

export type 笔画节点 = { 形: 字形; 笔画: number[]; 子项: 笔画节点[] };
export function 定位笔画(
	形: 字形,
	笔画 = 形.图形盒子.获取笔画列表().map((_, i) => i),
): 笔画节点 {
	if (是部件(形)) return { 形, 笔画, 子项: [] };
	const 子笔 = 形.部分列表.map((子) =>
		Array<number>(子.图形盒子.获取笔画列表().length).fill(-1),
	);
	let 位 = 0;
	for (const 块 of 形.笔画列表) {
		const 映射 = 子笔[块.index];
		for (let i = 块.from ?? 0; i <= (块.to ?? 映射.length - 1); i++)
			映射[i] = 确保存在(笔画[位++], "复合体笔序超出字形");
	}
	if (位 !== 笔画.length) throw Error("复合体笔序不完整");
	return { 形, 笔画, 子项: 形.部分列表.map((子, i) => 定位笔画(子, 子笔[i])) };
}
export function 转义XML(文本: string) {
	const 实体: Record<string, string> = {
		"&": "&amp;",
		"<": "&lt;",
		">": "&gt;",
		'"': "&quot;",
		"'": "&apos;",
	};
	return 文本.replace(/[&<>"']/gu, (字) => 实体[字]);
}

export function 路径标签(笔画: readonly string[]) {
	return 笔画.map((径) => `<path d="${转义XML(径)}"/>`).join("");
}
