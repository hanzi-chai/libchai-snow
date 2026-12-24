/** 固定布局，枚举简码分配，再按完整双目标合并前沿。 */
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
	type FeihuaData,
	loadData,
	准备分析,
	按首键分组,
	汇总评分,
	type 简码选项,
	计算最优简码,
	计算首键最优简码,
} from "./score";

export function 加权选项(
	data: FeihuaData,
	全码: string[],
	纯码长: Uint8Array,
	ρ: number,
): 简码选项 & { 允许二简: (i: number) => boolean } {
	const { 字频, 频序权重: 权 } = data;
	const 基准 = new Map<string, number>();
	for (const [i, 长] of 纯码长.entries())
		if (长 === 2) 基准.set(全码[i].slice(0, 2), 字频[i]);
	const 允许二简 = (i: number) =>
		字频[i] * ρ >= (基准.get(全码[i].slice(0, 2)) ?? 0);
	return {
		允许二简,
		排序: (a, b) => 权[b] - 权[a] || 字频[b] - 字频[a],
		选重收益(组, j, 长, 态) {
			const i = 组[j];
			if (长 === 2 && !允许二简(i)) return -Infinity;
			if (长 === 3) return 0;
			// 移出当前首选只省下递补者的权重，其余条目省下自身权重。
			const 已移出 = (态 & 1) + ((态 >> 1) & 1);
			return 已移出 === j ? (权[组[j + 1]] ?? 0) : 权[i];
		},
	};
}

export const 默认最大权重 = 5;

// 每种分配的收益是一条直线 A + λB。在两条最优线的交点再求一次最优解，
// 若没有中间斜率的更优线，则二者相邻。各首键独立，合并分界点即可。
function* 枚举分配(
	data: FeihuaData,
	全码: string[],
	选项: 简码选项,
	上限 = 默认最大权重,
) {
	const 简长 = new Uint8Array(全码.length);
	const 首键组 = 按首键分组(全码);
	const 分界 = new Map<number, number[][]>();
	function 求解(组: number[], λ: number) {
		for (const i of 组) 简长[i] = 0;
		return 计算首键最优简码(组, data, 全码, 简长, { ...选项, λ });
	}
	type 直线 = ReturnType<typeof 求解>;
	function 细分(组: number[], 左: 直线, 右: 直线) {
		if (左.减重 >= 右.减重) return;
		const λ = (左.省键 - 右.省键) / (右.减重 - 左.减重);
		if (!(λ > 0) || λ > 上限) return;
		const 中 = 求解(组, λ);
		if (左.减重 < 中.减重 && 中.减重 < 右.减重) {
			细分(组, 左, 中);
			细分(组, 中, 右);
		} else {
			const 组列 = 分界.get(λ) ?? [];
			组列.push(组);
			分界.set(λ, 组列);
		}
	}
	for (const 组 of 首键组) 细分(组, 求解(组, 0), 求解(组, 上限));
	const 界 = [...分界.keys()].filter((x) => x < 上限).sort((a, b) => a - b);
	// 也检查交点本身，同一 λ 有多个首键同时切换时，并列规则可能给出独立方案。
	for (const [i, 左] of [0, ...界].entries()) {
		const 变化 = 分界.get(左) ?? 首键组;
		let 交点: Uint8Array | undefined;
		if (左 > 0) {
			for (const 组 of 变化) 求解(组, 左);
			交点 = 简长.slice();
		}
		const 右 = 界[i] ?? 上限;
		const λ = 右 === Infinity ? Math.max(1, 左 * 2) : (左 + 右) / 2;
		for (const 组 of 变化) 求解(组, λ);
		yield { λ, 简长, 左, 右 };
		if (交点) yield { λ: 左, 简长: 交点, 左, 右: 左 };
	}
	if (Number.isFinite(上限)) {
		for (const 组 of 首键组) 求解(组, 上限);
		yield { λ: 上限, 简长, 左: 上限, 右: 上限 };
	}
}

function 读取解路径(路径: string, 仅前沿: boolean) {
	const 文件 = statSync(路径).isDirectory()
		? join(路径, "solutions", "pool.json")
		: 路径;
	if (basename(文件) !== "pool.json") return [文件];
	const 池 = JSON.parse(readFileSync(文件, "utf8"));
	const 路径集 = new Set<string>();
	for (const { filePath } of 仅前沿
		? 池.frontier
		: [...池.frontier, ...池.solutions]) {
		const 本地 = join(dirname(文件), basename(filePath));
		if (!existsSync(本地)) throw Error(`缺少布局 ${本地}`);
		路径集.add(本地);
	}
	if (!路径集.size) throw Error("解池为空");
	return [...路径集];
}

type 评分 = Extract<ReturnType<typeof 汇总评分>, { valid: true }>;
type 点 = 评分 & {
	source: string;
	weight: number;
	interval: [number, number | null];
	rho: number | null;
	codes: string;
};
export type 分配点 = Pick<点, "weight" | "objectives" | "rho" | "interval"> & {
	metrics: Pick<
		评分["metrics"],
		"average_code_length" | "actual_collisions" | "character_collision_rate"
	>;
};
export type 扩展结果 = {
	rhos: (number | null)[];
	maxLambda: number | null;
	samples: Record<string, 分配点[]>;
	input: string;
	layouts: number;
	evaluated: number;
	original: Omit<点, "codes">[];
	frontier: 点[];
};
const 不劣 = (a: 评分, b: 评分) =>
	a.objectives.code_efficiency <= b.objectives.code_efficiency &&
	a.objectives.mixed_collision_rate <= b.objectives.mixed_collision_rate;

function 主程序() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			rhos: { type: "string", default: "3" },
			"max-lambda": { type: "string", default: String(默认最大权重) },
			"include-pool": { type: "boolean" },
			input: { type: "string" },
			out: { type: "string" },
			help: { type: "boolean", short: "h" },
		},
	});
	if (values.help || positionals.length !== 1) {
		console.log(
			"用法：bun feihua/expand-frontier.ts <运行目录|pool.json|解.json> [--rhos 3] [--max-lambda 5] [--include-pool] [--input input.json] [--out 目录]",
		);
		process.exit(values.help ? 0 : 2);
	}
	const 上限 = Number(values["max-lambda"]);
	if (!(上限 > 0)) throw Error("max-lambda 须大于 0");
	const 路径 = resolve(positionals[0]);
	const 文件列表 = 读取解路径(路径, !values["include-pool"]);
	const 目录 = resolve(
		values.out ??
			join(
				statSync(路径).isDirectory() ? 路径 : dirname(路径),
				"expanded-frontier",
			),
	);
	const input = resolve(
		values.input ?? join(import.meta.dirname, "output", "input.json"),
	);
	const 数据 = loadData(input);
	const 比率 = [...new Set(values.rhos.split(",").map(Number))];
	if (比率.some((x) => !(x >= 1))) throw Error("ρ 须至少为 1");
	const samples: 扩展结果["samples"] = {};
	const original: 扩展结果["original"] = [];
	let 前沿: (Omit<点, "codes"> & { 码表: string })[] = [];
	let evaluated = 0;
	for (const source of 文件列表) {
		const 解 = JSON.parse(readFileSync(source, "utf8"));
		const { 全码, 复算 } = 准备分析(解, 数据);
		const 纯码长 = 计算最优简码(数据, 全码);
		const 已见 = new Set<string>();
		const 分配: 分配点[] = [];
		samples[basename(source)] = 分配;
		function 评价(
			简长: Uint8Array,
			weight: number,
			ρ: number,
			interval: 点["interval"],
		) {
			const 标识 = Buffer.from(简长).toString("latin1");
			if (已见.has(标识)) return;
			已见.add(标识);
			evaluated++;
			const 结果 = 复算(简长);
			const 分数 = 汇总评分(结果);
			if (!分数.valid) throw Error(分数.error);
			const 点 = {
				...分数,
				source,
				weight,
				interval,
				rho: Number.isFinite(ρ) ? ρ : null,
			};
			if (!weight) original.push(点);
			const {
				average_code_length,
				actual_collisions,
				character_collision_rate,
			} = 点.metrics;
			分配.push({
				weight,
				interval,
				rho: 点.rho,
				objectives: 点.objectives,
				metrics: {
					average_code_length,
					actual_collisions,
					character_collision_rate,
				},
			});
			if (前沿.some((p) => 不劣(p, 分数))) return;
			前沿 = 前沿.filter((p) => !不劣(分数, p));
			const 码表 = 结果.码表行
				.map(
					({ 字, 声母, 全码, 简码 }) =>
						`${字}\t${声母}\t${全码}\t${简码 ?? ""}\n`,
				)
				.join("");
			前沿.push({ ...点, 码表 });
		}
		const 起点: 点["interval"] = [0, 0];
		评价(纯码长, 0, Infinity, 起点);
		for (const ρ of 比率) {
			const 选项 = 加权选项(数据, 全码, 纯码长, ρ);
			for (const { λ, 简长, 左, 右 } of 枚举分配(数据, 全码, 选项, 上限)) {
				const 终点 = 右 === Infinity ? null : 右;
				if (
					左 === 0 &&
					比率.length === 1 &&
					简长.every((长, i) => 长 === 纯码长[i])
				)
					起点[1] = 终点;
				评价(简长, λ, ρ, [左, 终点]);
			}
		}
		分配.sort((a, b) => a.weight - b.weight);
	}
	前沿.sort(
		(a, b) => a.objectives.code_efficiency - b.objectives.code_efficiency,
	);
	mkdirSync(目录, { recursive: true });
	const frontier = 前沿.map(({ 码表, ...点 }, i) => {
		const codes = `codes-${i + 1}.tsv`;
		writeFileSync(join(目录, codes), `字\t声母\t全码\t简码\n${码表}`);
		return { ...点, codes };
	});
	const 文件 = join(目录, "frontier.json");
	const 结果: 扩展结果 = {
		rhos: 比率.map((x) => (Number.isFinite(x) ? x : null)),
		maxLambda: Number.isFinite(上限) ? 上限 : null,
		samples,
		input,
		layouts: 文件列表.length,
		evaluated,
		original,
		frontier,
	};
	writeFileSync(`${文件}.tmp`, `${JSON.stringify(结果, null, 2)}\n`);
	renameSync(`${文件}.tmp`, 文件);
	console.log(
		`${文件列表.length} 个布局，复算 ${evaluated} 种分配，前沿 ${前沿.length} 个点，已写入 ${文件}`,
	);
}
if (import.meta.main) 主程序();
