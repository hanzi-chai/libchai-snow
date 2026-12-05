import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Solution, SolutionScoreResult } from "libchai-evolve";

const 大集合 = "bpmfdtnlgkhjqxzcsrvwy";
const 小集合 = "_eioua;/,.";
const 补码域 = [...大集合].filter((键) => !"qzpyb".includes(键));
const 左手 = "qwrtsdfgzxcvb";
const 保留两码 = ["p,", "p.", "p/", "y,", "y.", "y/", "ce", "nu", "mu", "xe"];
const 单键特简 = new Map(
	Object.entries({
		的: "e",
		是: "i",
		我: "o",
		不: "u",
		了: "a",
		在: ";",
		和: "/",
	}),
);

type 安排 =
	| null
	| ["key" | "first" | "second", string]
	| ["merge", number]
	| ["root_final" | "initial_final", number, number];
type 条件 = [number, boolean, 安排];
interface 选项 {
	value: 安排;
	when?: 条件[];
	cost?: number;
}
interface 字条目 {
	char: string;
	blocks: number[];
	simplified: number | null;
	traditional: number | null;
	standard: boolean;
}
interface 数据 {
	version: 1;
	elements: Array<{
		name: string;
		kind: "initial" | "final" | "root";
		options: 选项[];
	}>;
	blocks: number[][][];
	entries: 字条目[];
	syllables: Array<[number, number, number]>;
	short_codes: Record<string, string>;
	root_overrides: string[];
	reserved_codes: string[];
	equivalence: Record<string, number>;
	distribution: Record<string, [number, number, number]>;
}

function 索引(值: unknown, 长度: number): 值 is number {
	return typeof 值 === "number" && Number.isInteger(值) && 值 >= 0 && 值 < 长度;
}

function 频率(值: number | null) {
	return 值 === null || (Number.isFinite(值) && 值 >= 0);
}

export function loadData(目录: string): 数据 {
	const data = JSON.parse(
		readFileSync(join(目录, "input.json"), "utf8"),
	) as 数据;
	if (
		data.version !== 1 ||
		!Array.isArray(data.elements) ||
		!data.elements.length ||
		!Array.isArray(data.blocks) ||
		!data.blocks.length ||
		!Array.isArray(data.entries) ||
		!data.entries.length ||
		!Array.isArray(data.syllables) ||
		!data.syllables.length ||
		!data.short_codes ||
		!Array.isArray(data.root_overrides) ||
		!Array.isArray(data.reserved_codes) ||
		!data.equivalence ||
		!data.distribution
	)
		throw Error("清韵输入结构无效");
	const 键表 = 大集合 + 小集合;
	const 是键 = (键: string, 表: string) =>
		typeof 键 === "string" && 键.length === 1 && 表.includes(键);
	const 是两码 = (码: string) =>
		typeof 码 === "string" &&
		码.length === 2 &&
		[...码].every((键) => 是键(键, 键表));
	function 合法安排(值: 安排, 上限: number): boolean {
		if (值 === null) return true;
		if (!Array.isArray(值)) return false;
		switch (值[0]) {
			case "key":
				return 值.length === 2 && 是键(值[1], 键表);
			case "first":
			case "second":
				return 值.length === 2 && 是键(值[1], 大集合);
			case "merge":
				return 值.length === 2 && 索引(值[1], 上限);
			case "root_final":
			case "initial_final":
				return 值.length === 3 && 索引(值[1], 上限) && 索引(值[2], 上限);
			default:
				return false;
		}
	}
	for (const [i, 元素] of data.elements.entries()) {
		if (
			typeof 元素.name !== "string" ||
			!["initial", "final", "root"].includes(元素.kind) ||
			!Array.isArray(元素.options) ||
			!元素.options.length
		)
			throw Error(`元素 ${i} 定义无效`);
		for (const { value, when = [], cost = 0 } of 元素.options) {
			if (
				!合法安排(value, i) ||
				!Number.isFinite(cost) ||
				!Array.isArray(when) ||
				!when.every(
					([元素, 相等, 值]) =>
						索引(元素, data.elements.length) &&
						typeof 相等 === "boolean" &&
						合法安排(值, 元素),
				)
			)
				throw Error(`元素 ${i} 的安排无效`);
		}
	}
	for (const 候选 of data.blocks) {
		if (
			!Array.isArray(候选) ||
			!候选.length ||
			!候选.every(
				(拆分) =>
					Array.isArray(拆分) &&
					拆分.length >= 1 &&
					拆分.length <= 4 &&
					拆分.every(
						(根) =>
							索引(根, data.elements.length) &&
							data.elements[根].kind === "root",
					),
			)
		)
			throw Error("字块含非法拆分");
	}
	const 字集 = new Set<string>();
	for (const {
		char,
		blocks,
		simplified,
		traditional,
		standard,
	} of data.entries) {
		if (
			typeof char !== "string" ||
			[...char].length !== 1 ||
			字集.has(char) ||
			!Array.isArray(blocks) ||
			!blocks.length ||
			blocks.length > 4 ||
			!blocks.every((块) => 索引(块, data.blocks.length)) ||
			!频率(simplified) ||
			!频率(traditional) ||
			typeof standard !== "boolean"
		)
			throw Error(`无效字条目：${char}`);
		字集.add(char);
	}
	if (
		data.syllables.some(
			([声, 韵, 频]) =>
				data.elements[声]?.kind !== "initial" ||
				data.elements[韵]?.kind !== "final" ||
				!Number.isFinite(频) ||
				频 < 0,
		)
	)
		throw Error("无效音节记录");
	if (
		!Object.values(data.short_codes).every(
			(码) => 是两码(码) && 大集合.includes(码[0]),
		) ||
		!data.reserved_codes.every(是两码) ||
		!data.root_overrides.every((字) => typeof 字 === "string") ||
		!Object.values(data.equivalence).every(
			(值) => Number.isFinite(值) && 值 >= 0,
		)
	)
		throw Error("清韵简码或组合当量数据无效");
	for (const [键, 参数] of Object.entries(data.distribution)) {
		if (
			!是键(键, 键表) ||
			!Array.isArray(参数) ||
			参数.length !== 3 ||
			!参数.every((值) => Number.isFinite(值) && 值 >= 0)
		)
			throw Error(`键 ${键} 的分布参数无效`);
	}
	return data;
}

function 解析安排(data: 数据, 决策: number[]) {
	const 选中 = data.elements.map((元素, i) => 元素.options[决策[i]]);
	const 值列表 = 选中.map(({ value }) => JSON.stringify(value));
	const 键: string[] = [];
	const 第二主根 = new Set<string>();
	const 声韵字根 = new Map([...大集合].map((键) => [键, 0]));
	let 第一主根数 = 0;
	let 字根难度 = 0;
	let 韵母难度 = 0;
	for (const [i, { value, when = [] }] of 选中.entries()) {
		const { name, kind, options } = data.elements[i];
		if (
			when.some(
				([元素, 相等, 值]) => (值列表[元素] === JSON.stringify(值)) !== 相等,
			)
		)
			throw Error(`元素 ${name} 不满足安排条件`);
		const 难度 =
			options.find(({ value }) => JSON.stringify(value) === 值列表[i])?.cost ??
			0;
		if (kind === "root") 字根难度 += 难度;
		if (kind === "final") 韵母难度 += 难度;
		if (value === null) {
			if (kind !== "root") throw Error(`音码元素 ${name} 不能关闭`);
			键.push("");
			continue;
		}
		const [类别, 首] = value;
		switch (类别) {
			case "key":
				键.push(首);
				break;
			case "first":
				第一主根数++;
				键.push(首 + (左手.includes(首) ? "i" : "e"));
				break;
			case "second":
				if (第二主根.has(首)) throw Error(`第二主根键 ${首} 重复`);
				第二主根.add(首);
				键.push(首 + (左手.includes(首) ? "o" : "a"));
				break;
			case "merge":
				if (!键[首]) throw Error(`元素 ${name} 归并到关闭的目标`);
				键.push(键[首]);
				break;
			case "initial_final":
			case "root_final": {
				const 韵 = value[2];
				if (!键[首] || !键[韵]) throw Error(`元素 ${name} 引用关闭的目标`);
				键.push(键[首][0] + 键[韵][0]);
				const 数量 = 声韵字根.get(键[首][0]);
				if (类别 === "initial_final" && 数量 !== undefined)
					声韵字根.set(键[首][0], 数量 + 1);
				break;
			}
		}
	}
	if (第一主根数 !== 6 || 第二主根.size !== 大集合.length)
		throw Error("需要六个第一主根及每个大集合键各一个第二主根");
	const 数量 = [...声韵字根.values()];
	const 均值 = 数量.reduce((和, 值) => 和 + 值, 0) / 数量.length;
	const 字根分布偏差 = 数量.reduce((和, 值) => 和 + (值 - 均值) ** 2, 0);
	return { 键, 字根难度, 韵母难度, 字根分布偏差 };
}

function 生成编码(data: 数据, 键: string[], 补: string) {
	const 字块 = data.blocks.map((候选, i) => {
		const 拆分 = 候选.find((根列表) => 根列表.every((根) => 键[根]));
		if (!拆分) throw Error(`字块 ${i} 无可用拆分`);
		return 拆分;
	});
	const 条目 = data.entries.map((字) => {
		const 根列 = 字.blocks.flatMap((块) => 字块[块]);
		const 取根 =
			根列.length > 4 ? [...根列.slice(0, 3), 根列[根列.length - 1]] : 根列;
		const 码列 = 取根.map((根) => 键[根]);
		const 前缀 = 码列
			.slice(0, -1)
			.map((码) => 码[0])
			.join("");
		const 末码 = 码列[码列.length - 1];
		const 全码 = 前缀 + (码列.length === 4 ? 末码[0] : 末码.padEnd(2, " "));
		if ([...全码.slice(0, -1)].some((码) => !大集合.includes(码)))
			throw Error(`字 ${字.char} 的全码前缀超出大集合`);
		return { ...字, 全码, 计重码: 全码, 简码: 全码, 字根字: 取根.length === 1 };
	});
	const 简序 = 条目
		.filter((字) => 字.simplified !== null)
		.sort((甲, 乙) => (乙.simplified ?? 0) - (甲.simplified ?? 0));
	const 繁序 = 条目
		.filter((字) => 字.traditional !== null)
		.sort((甲, 乙) => (乙.traditional ?? 0) - (甲.traditional ?? 0));
	const 简排名 = new Map(简序.map((字, i) => [字, i]));
	const 保留 = new Set(
		data.reserved_codes.concat(Object.values(data.short_codes)),
	);
	const 覆盖 = new Set(data.root_overrides);
	const 字根字 = 条目.filter((字) => 字.字根字);
	for (const 字 of 字根字) if (覆盖.has(字.char)) 保留.add(字.全码);
	字根字.sort(
		(甲, 乙) => (简排名.get(甲) ?? Infinity) - (简排名.get(乙) ?? Infinity),
	);
	for (const 字 of 字根字) {
		if (!覆盖.has(字.char)) {
			if (字.standard && 字.simplified !== null) {
				if (
					((简排名.get(字) ?? Infinity) < 1000 || 保留两码.includes(字.全码)) &&
					!保留.has(字.全码)
				)
					保留.add(字.全码);
				else 字.计重码 = 补 + 字.全码;
			} else 字.计重码 = 补.repeat(2) + 字.全码;
		}
		字.简码 = 字.计重码;
	}
	for (const 字 of 条目) {
		字.简码 = data.short_codes[字.char] ?? 单键特简.get(字.char) ?? 字.简码;
	}

	// 原编码器按首码分配两键简码，然后按剩余四码队首分配带空格的简码。
	for (const 首 of 大集合) {
		const 可用 = [...小集合]
			.map((尾) => 首 + 尾)
			.filter((码) => !保留.has(码) && !保留两码.includes(码))
			.sort(
				(甲, 乙) => (data.equivalence[甲] ?? 0) - (data.equivalence[乙] ?? 0),
			);
		const 队列 = Array.from(
			{ length: 大集合.length + 1 },
			() => [] as typeof 条目,
		);
		for (const [i, 字] of 简序.entries()) {
			if (
				字.字根字 ||
				单键特简.has(字.char) ||
				Object.hasOwn(data.short_codes, 字.char)
			) {
				const 占位 = 可用.indexOf(字.简码);
				if (占位 >= 0) 可用.splice(占位, 1);
				continue;
			}
			if (i >= 3000 || 字.全码[0] !== 首) continue;
			const 组 = 字.全码.length === 3 ? 0 : 大集合.indexOf(字.全码[1]) + 1;
			if (队列[组].length < 12) 队列[组].push(字);
		}
		for (const 简码 of 可用) {
			let 最佳 = 0;
			let 最大 = 0;
			for (const [i, 当前] of 队列.entries()) {
				const 频 =
					(当前[0]?.simplified ?? 0) + (i ? (当前[1]?.simplified ?? 0) : 0);
				if (频 > 最大) {
					最佳 = i;
					最大 = 频;
				}
			}
			const 字 = 队列[最佳].shift();
			if (字) 字.简码 = 简码;
		}
		for (const [i, 当前] of 队列.entries()) {
			if (i > 0 && 当前[0] && 当前[0] !== 条目[0])
				当前[0].简码 = `${首}${大集合[i - 1]}_`;
		}
	}
	return { 条目, 简序, 繁序 };
}

function 当量(码: string, 表: 数据["equivalence"]) {
	let 总量 = 0;
	for (let 长 = 2; 长 <= 4; 长++) {
		for (let 起 = 0; 起 + 长 <= 码.length; 起++)
			总量 += 表[码.slice(起, 起 + 长)] ?? 0;
	}
	return 总量;
}

export function score(解: unknown, data: 数据) {
	try {
		const { assignments: 决策, supplement: 补 } =
			(解 as { assignments?: unknown; supplement?: unknown }) ?? {};
		if (
			!Array.isArray(决策) ||
			决策.length !== data.elements.length ||
			!决策.every((值, i) => 索引(值, data.elements[i].options.length)) ||
			typeof 补 !== "string" ||
			补.length !== 1 ||
			!补码域.includes(补)
		)
			throw Error("清韵解的安排或补码键无效");
		const { 键, 字根难度, 韵母难度, 字根分布偏差 } = 解析安排(data, 决策);
		const { 条目, 简序, 繁序 } = 生成编码(data, 键, 补);
		function 稳健选重(顺序: typeof 条目, 衰减: number) {
			const 已见 = new Set<string>();
			let 选重 = 0;
			let 总频 = 0;
			for (const [i, 字] of 顺序.entries()) {
				const 频 = Math.exp(-Math.min(i, 6000) / 衰减);
				if (已见.has(字.计重码)) 选重 += 频;
				已见.add(字.计重码);
				总频 += 频;
			}
			if (!总频) throw Error("缺少简体或繁体词频数据");
			return 选重 / 总频;
		}
		const 简体选重 = 稳健选重(简序, 1500);
		const 繁体选重 = 稳健选重(繁序, 1000);
		const 简总频 = 简序.reduce((和, 字) => 和 + (字.simplified ?? 0), 0);
		const 繁总频 = 繁序.reduce((和, 字) => 和 + (字.traditional ?? 0), 0);
		if (!(简总频 > 0 && 繁总频 > 0)) throw Error("简繁总频率必须大于零");
		const 码频 = new Map<string, number>();
		let 通打选重 = 0;
		let 平方选重 = 0;
		for (const 字 of 条目) {
			const 已有 = 码频.get(字.计重码) ?? 0;
			if (已有 > 0) {
				通打选重 +=
					((字.simplified ?? 0) / 简总频 + (字.traditional ?? 0) / 繁总频) / 2;
				平方选重 += 2 * 已有 - 1;
			}
			码频.set(字.计重码, 已有 + 1);
		}

		const 按键数 = new Map<string, number>();
		let 码长 = 0;
		let 稳健组合量 = 0;
		let 稳健组合数 = 0;
		for (const [i, 字] of 简序.slice(0, 3000).entries()) {
			const 频 = (字.simplified ?? 0) / 简总频;
			const 稳健频 = Math.exp(-i / 1500);
			码长 += 频 * 字.简码.length;
			for (const 键 of 字.简码) {
				if (键 !== " ") 按键数.set(键, (按键数.get(键) ?? 0) + 频);
			}
			稳健组合数 += 稳健频 * (字.简码.length - 1);
			稳健组合量 +=
				稳健频 * 当量(字.简码.replaceAll(" ", ""), data.equivalence);
		}
		if (!码长 || !稳健组合数) throw Error("无法计算简体码长或组合当量");
		let 分布偏差 = 0;
		for (const [键, [理想, 低惩罚, 高惩罚]] of Object.entries(
			data.distribution,
		)) {
			const 差 = (按键数.get(键) ?? 0) / 码长 - 理想;
			分布偏差 += 差 > 0 ? 差 * 高惩罚 : -差 * 低惩罚;
		}

		const 音码频 = new Map<string, number>();
		let 音总频 = 0;
		for (const [声, 韵, 频] of data.syllables) {
			const 码 = 键[声][0] + 键[韵][0];
			音码频.set(码, (音码频.get(码) ?? 0) + 频);
			音总频 += 频;
		}
		if (!(音总频 > 0)) throw Error("音节总频率必须大于零");
		let 双拼熵 = 0;
		let 音码当量 = 0;
		for (const [码, 频] of 音码频) {
			if (频 === 0) continue;
			const 权 = 频 / 音总频;
			双拼熵 -= 权 * Math.log2(权);
			音码当量 += 权 * 当量(码, data.equivalence);
		}
		const 稳健当量 = 稳健组合量 / 稳健组合数;
		const 目标 =
			100 * 简体选重 +
			7 * 稳健当量 +
			3 * 分布偏差 +
			1.5 * (码长 - 2.5) +
			20 * 繁体选重 +
			20 * 通打选重 +
			(2 * 平方选重) / 20992 +
			音码当量 +
			0.0012 * 字根难度 +
			0.012 * 韵母难度 +
			0.0003 * 字根分布偏差 +
			0.5 * (7 - 双拼熵);
		if (!Number.isFinite(目标)) throw Error("清韵目标值超出范围");
		return {
			valid: true,
			objective: 目标,
			metrics: {
				simplified_robust_collision_rate: 简体选重,
				traditional_robust_collision_rate: 繁体选重,
				combined_collision_rate: 通打选重,
				combined_squared_collisions: 平方选重,
				robust_equivalence: 稳健当量,
				key_distribution_penalty: 分布偏差,
				mean_code_length: 码长,
				pinyin_entropy: 双拼熵,
				pinyin_equivalence: 音码当量,
				root_difficulty: 字根难度,
				final_difficulty: 韵母难度,
				root_distribution_penalty: 字根分布偏差,
			},
		};
	} catch (错误) {
		return { valid: false, error: String(错误) };
	}
}

let 冻结数据: 数据 | undefined;

export default function evaluate(solution: Solution): SolutionScoreResult {
	冻结数据 ??= loadData(join(import.meta.dirname, "data"));
	return score(solution, 冻结数据);
}
