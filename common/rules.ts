import { dump, load } from "js-yaml";
import { 确保存在 } from "./glyphs.ts";
export const 归并文件 = new URL("./merge.yaml", import.meta.url);
export const 形托文件 = new URL("./shape.yaml", import.meta.url);
export const 单元文件 = new URL("./units.yaml", import.meta.url);

export const 部首文件 = new URL("./gf0011.yaml", import.meta.url);
const 全集合 = "abcdefghijklmnopqrstuvwxyz;,./";
export type 单元 = { type: string; strokes: number[] };
export function 读取单元记录(原文: string) {
	const 记录 = load(原文) as { id: string; units: 单元[] }[];
	return new Map(记录.map(({ id, units }) => [Number.parseInt(id, 16), units]));
}
const 形托文件头 =
	"# 字根形托表：字根 ID → 形托键（单字符或键数组，支持全部 30 键）。";

function 校验形托键列表(值: unknown, id: string): string[] {
	const 原列 = typeof 值 === "string" ? [值] : 值;
	if (
		!Array.isArray(原列) ||
		!原列.length ||
		!原列.every(
			(k) => typeof k === "string" && k.length === 1 && 全集合.includes(k),
		)
	)
		throw Error(`字根 ${id} 的形托键须为全集合 30 键内的单字符或非空键数组`);
	const 去重 = [...new Set(原列)];
	if (去重.length !== 原列.length) throw Error(`字根 ${id} 的形托键包含重复项`);
	return 去重;
}

export function 读取形托记录(原文: string): Record<string, string[]> {
	const 记录 = load(原文) ?? {};
	if (!记录 || typeof 记录 !== "object" || Array.isArray(记录))
		throw Error("shape.yaml 须为「字根 ID → 形托键」映射");
	const 结果: Record<string, string[]> = {};
	for (const [id, 值] of Object.entries(记录)) {
		if (!/^(?:[1-5]|[0-9a-f]{5})$/.test(id))
			throw Error(`shape.yaml 含无效字根 ID：${id}`);
		结果[id] = 校验形托键列表(值, id);
	}
	return 结果;
}

function 序列化形托记录(记录: Record<string, string[]>): string {
	const 键列表 = Object.keys(记录).sort();
	if (!键列表.length) return `${形托文件头}\n{}\n`;
	const 行 = 键列表.map((id) => {
		const 键 = 记录[id];
		const 值 =
			键.length === 1
				? dump(键[0], { quotingType: '"' }).trim()
				: dump(键, { flowLevel: 0, lineWidth: -1, quotingType: '"' }).trim();
		return `"${id}": ${值}`;
	});
	return `${形托文件头}\n${行.join("\n")}\n`;
}

export function 修改形托记录(
	原表: Record<string, string[]>,
	id: unknown,
	键列表: unknown,
	笔顺: Map<string, string>,
) {
	if (typeof id !== "string" || !/^(?:[1-5]|[0-9a-f]{5})$/.test(id))
		throw Error(`无效字根 ID：${String(id)}`);
	const 记录: Record<string, string[]> = Object.fromEntries(
		Object.entries(原表).map(([k, v]) => [k, [...v]]),
	);
	if (键列表 === null || (Array.isArray(键列表) && 键列表.length === 0)) {
		delete 记录[id];
	} else {
		if (!笔顺.has(id)) throw Error(`未知字根：${id}`);
		记录[id] = 校验形托键列表(键列表, id);
	}
	return { 形托: 序列化形托记录(记录), id };
}

export const 归并原因 = [
	"同笔重复",
	"字源",
	"认同",
	"整体轮廓一致",
	"笔画按类一致",
];
export type 归并记录 = {
	type: string;
	group: string[];
	strong?: boolean;
	fold?: boolean;
};

function 校验记录(值: unknown): asserts 值 is 归并记录 {
	if (!值 || typeof 值 !== "object") throw Error("无效归并记录");
	const { type, group, strong, fold } = 值 as 归并记录;
	if (!归并原因.includes(type)) throw Error(`未知归并原因：${type}`);
	if (
		!Array.isArray(group) ||
		group.length < 2 ||
		new Set(group).size !== group.length ||
		!group.every(
			(id) => typeof id === "string" && /^(?:[1-5]|[0-9a-f]{5})$/.test(id),
		)
	)
		throw Error("归并组须含至少两个不同的有效字根 ID");
	if (strong !== undefined && typeof strong !== "boolean")
		throw Error("归并标记格式无效");
	if (fold !== undefined && typeof fold !== "boolean")
		throw Error("折叠标记格式无效");
	if (fold && (!strong || type === "字源"))
		throw Error("视觉折叠（fold）仅允许用于非字源强归并组");
}

function 规范归并记录({ type, group, strong, fold }: 归并记录): 归并记录 {
	if (!strong) return { type, group };
	return fold
		? { type, group, strong: true, fold: true }
		: { type, group, strong: true };
}

export function 读取归并记录(原文: string): 归并记录[] {
	const 记录 = load(原文) ?? [];
	if (!Array.isArray(记录)) throw Error("merge.yaml 须为归并组列表");
	return 记录.map((项) => {
		校验记录(项);
		return 规范归并记录(项);
	});
}

export function 修改归并记录(
	原表: 归并记录[],
	id: number,
	项: unknown,
	笔顺: Map<string, string>,
) {
	if (!Number.isSafeInteger(id) || id < 0 || id > 原表.length)
		throw Error("无效归并记录序号");
	const 记录 = 原表.map((组) => ({ ...组, group: [...组.group] }));
	if (项 === null) {
		if (!记录[id]) throw Error("要删除的归并组不存在");
		记录.splice(id, 1);
	} else {
		校验记录(项);
		for (const 名 of 项.group)
			if (!笔顺.has(名)) throw Error(`未知字根：${名}`);
		const 签名 = (组: 归并记录) =>
			JSON.stringify([组.type, [...组.group].sort()]);
		const 键 = 签名(项);
		if (记录.some((组, i) => i !== id && 签名(组) === 键))
			throw Error(`归并组重复：${项.type} · ${项.group.join("、")}`);
		记录[id] = 规范归并记录(项);
	}

	const 分类 = new Map(归并原因.map((原因) => [原因, [] as 归并记录[]]));
	const 目标 = 记录[id];
	for (const 组 of 记录) {
		if (组.type === "笔画按类一致") {
			const 序 = 确保存在(笔顺.get(组.group[0]), "缺少字根笔顺");
			if (组.group.some((名) => 笔顺.get(名) !== 序))
				throw Error(
					`笔画按类一致要求所有成员的笔顺相同：${组.group.join("、")}`,
				);
		}
		分类.get(组.type)?.push(组);
	}
	const 列表 = [...分类.values()]
		.filter((类) => 类.length)
		.sort((a, b) => a.length - b.length)
		.flat();
	return {
		归并: dump(列表, { flowLevel: 1, lineWidth: -1, quotingType: '"' }),
		序号: 项 === null ? id : 列表.indexOf(目标),
	};
}
