import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Solution, SolutionScoreResult } from "libchai-evolve";

const 固定 = "bpmdtn";
const 三键组 = ["gkh", "jqx", "zcs", "wyv"];
const 组字符 = 三键组.join("");
const 单键组 = "rlf";
const 元音组 = "aeiou";
const 元素表 = 固定 + 组字符 + 单键组 + 元音组;
const 目标表 = 固定 + (组字符 + 单键组 + 元音组).toUpperCase();

interface 数据 {
	version: 1;
	pairs: Array<[string, number]>;
	costs: Record<string, number>;
}

export function loadData(目录: string): 数据 {
	const data = JSON.parse(
		readFileSync(join(目录, "input.json"), "utf8"),
	) as 数据;
	if (
		data.version !== 1 ||
		!Array.isArray(data.pairs) ||
		!data.pairs.length ||
		!data.costs ||
		typeof data.costs !== "object"
	)
		throw Error("四拼输入结构无效");
	let 总频数 = 0;
	for (const [组合, 频数] of data.pairs) {
		if (
			typeof 组合 !== "string" ||
			组合.length !== 2 ||
			[...组合].some((元素) => !元素表.includes(元素)) ||
			!Number.isFinite(频数) ||
			频数 <= 0
		)
			throw Error(`无效的元素对或频数：${组合}`);
		总频数 += 频数;
	}
	if (!Number.isFinite(总频数)) throw Error("四拼总频数超出范围");
	for (const 首 of 目标表) {
		for (const 尾 of 目标表) {
			const 代价 = data.costs[首 + 尾];
			if (!Number.isFinite(代价) || 代价 < 0)
				throw Error(`缺少有效键对代价：${首}${尾}`);
		}
	}
	return data;
}

function 排列(候选: unknown, 长度: number): 候选 is number[] {
	return (
		Array.isArray(候选) &&
		候选.length === 长度 &&
		new Set(候选).size === 长度 &&
		候选.every((值) => Number.isInteger(值) && 值 >= 0 && 值 < 长度)
	);
}

export function score(解: unknown, data: 数据) {
	try {
		const {
			triples: 三组,
			singles: 单组,
			vowels: 元音,
		} = (解 as { triples?: unknown; singles?: unknown; vowels?: unknown }) ??
		{};
		if (!排列(三组, 4) || !排列(单组, 3) || !排列(元音, 5)) {
			throw Error("四拼解必须提供合法的三键组、单键组和元音排列");
		}
		const 键位 =
			固定 +
			三组
				.map((索引) => 三键组[索引])
				.join("")
				.toUpperCase() +
			单组
				.map((索引) => 单键组[索引])
				.join("")
				.toUpperCase() +
			元音
				.map((索引) => 元音组[索引])
				.join("")
				.toUpperCase();
		let 总频数 = 0;
		let 总代价 = 0;
		for (const [组合, 频数] of data.pairs) {
			const 首 = 键位[元素表.indexOf(组合[0])];
			const 尾 = 键位[元素表.indexOf(组合[1])];
			总频数 += 频数;
			总代价 += 频数 * data.costs[首 + 尾];
		}
		const 目标 = 总代价 / 总频数;
		if (!Number.isFinite(目标)) throw Error("四拼目标值超出范围");
		return { valid: true as const, objectives: { mean_pair_cost: 目标 } };
	} catch (错误) {
		return { valid: false as const, error: String(错误) };
	}
}

let 冻结数据: 数据 | undefined;

export default function evaluate(solution: Solution): SolutionScoreResult {
	冻结数据 ??= loadData(join(import.meta.dirname, "data"));
	return score(solution, 冻结数据);
}
