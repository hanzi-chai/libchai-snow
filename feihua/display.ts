import { isDeepStrictEqual } from "node:util";
import { type 字形拼写运算, 是部件, type 模式, type 配置 } from "hanzi-chai";
import type { 笔画节点 as 节点 } from "../common/glyphs.ts";

export function 判定正根位置(
	树: 节点,
	正部位: number,
	正根笔画: readonly number[],
) {
	if (树.子项[正部位].笔画.every((笔) => 笔 < 0 || 正根笔画.includes(笔))) {
		if (正部位 === 0) return "取前";
		if (正部位 === 树.子项.length - 1) return "取后";
	}
	return "其他";
}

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
export function 显示配置(配置: 配置): 配置 {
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
	return {
		...配置,
		data: {
			...配置.data,
			glyph_algebra: 配置.data?.glyph_algebra
				?.filter((运算) => !是准包围(运算))
				.map((运算) => ({ ...运算, from: 显示匹配模式(运算.from) })),
		},
	};
}

export function 显示笔序(分析: 节点, 显示: 节点): number[] {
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
