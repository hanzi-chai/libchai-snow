import { dump, load } from "js-yaml";

type 根笔位 = { root: string; strokes: number[] };
type 禁用正根 = { id: string } & (
	| 根笔位
	| { borrow: { id: string; char: string }; strokes: number[] }
);
export type 末首规则 = { id: string; split: 根笔位[] };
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

// 标识只用于查表和页面交互，不依赖 YAML 的字段顺序或拆分的排列顺序。
export function 取法标识(项: 禁用正根 | 末首规则) {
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

export function 序列化扩展规则({
	禁用候选,
	禁用取法,
	启用末首,
}: ReturnType<typeof 读取扩展规则>) {
	const 排序 = <T>(表: ReadonlyMap<string, T>) =>
		[...表.keys()].sort().map((k) => 表.get(k));
	return dump(
		{
			...(禁用候选.size && { disabled_roots: [...禁用候选].sort() }),
			disabled_heads: 排序(禁用取法),
			enabled_last_first: 排序(启用末首),
		},
		{ lineWidth: -1, flowLevel: 2, quotingType: '"', noRefs: true },
	);
}
