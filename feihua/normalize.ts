/** 对已求出的自由声母布局统一置换 A 区键，保留原始解。 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
	type FeihuaData,
	loadData,
	score,
	读取解文件,
	默认声键,
} from "./score.ts";

const 单字母 = Object.keys(默认声键).filter((声) => 声.length === 1);

function 整理(数据: FeihuaData, 路径: string, 输出: string) {
	if (resolve(路径) === resolve(输出)) throw Error("请单独保存置换后的解");
	const 解 = 读取解文件(路径, 数据);
	const 原评分 = score(解, 数据);
	if (!原评分.valid)
		throw Error(`${路径} 不是有效的自由布局解：${原评分.error}`);

	const 原布局 = { ...解.initial_keys };
	// 同组中至多一个单字母可以匹配。按固定声母顺序打破平局，
	// 使输入解即使事先经过任意整体置换，也能得到同一个代表。
	const 置换 = new Map<string, string>();
	for (const 声 of 单字母) {
		const 键 = 原布局[声];
		if (!置换.has(键)) 置换.set(键, 声);
	}
	const 上限 = 置换.size;
	const 已用 = new Set(置换.values());
	const 空键 = 单字母.filter((键) => !已用.has(键));
	for (const 声 of [...Object.keys(默认声键), "0"]) {
		const 键 = 原布局[声];
		if (!置换.has(键)) 置换.set(键, 空键[置换.size - 上限]);
	}
	if (
		置换.size !== 单字母.length ||
		new Set(置换.values()).size !== 单字母.length
	)
		throw Error("未得到完整的 A 区置换");
	const 换键 = (键: string) => 置换.get(键) ?? 键;
	for (const [声, 键] of Object.entries(解.initial_keys))
		解.initial_keys[声] = 换键(键);
	for (const [根, 值] of Object.entries(解.assignments)) {
		if (typeof 值 === "string") 解.assignments[根] = 换键(值);
		else if (Array.isArray(值)) 值[1] = 换键(值[1]);
	}
	解.key_name_roots = Object.fromEntries(
		Object.entries(解.key_name_roots).map(([键, 根]) => [换键(键), 根]),
	);
	for (const 项 of 解.short_lengths ?? []) 项.initial = 换键(项.initial);
	const 布局 = 解.initial_keys;
	const 匹配数 = (表: Record<string, string>) =>
		单字母.filter((声) => 表[声] === 声).length;
	if (匹配数(布局) !== 上限) throw Error("未达到同名匹配上限");
	const 复算 = score(解, 数据);
	if (!isDeepStrictEqual(原评分, 复算))
		throw Error(`${路径} 置换前后评分不一致：${JSON.stringify(复算)}`);
	writeFileSync(输出, JSON.stringify(解, null, 2));
	return {
		来源: resolve(路径),
		文件: 输出,
		原布局,
		布局,
		置换: Object.fromEntries(置换),
		匹配前: 匹配数(原布局),
		匹配后: 匹配数(布局),
		上限,
		同键组: Object.fromEntries(
			单字母.map((键) => [
				键,
				Object.keys(布局).filter((声) => 布局[声] === 键),
			]),
		),
		...复算,
	};
}

const { values } = parseArgs({
	options: {
		input: { type: "string" },
		solution: { type: "string" },
		run: { type: "string" },
		"output-dir": { type: "string" },
	},
});
if (
	!values.input ||
	!values["output-dir"] ||
	Boolean(values.run) === Boolean(values.solution)
)
	throw Error(
		"用法：bun feihua/normalize.ts --input <输入> (--solution <解> | --run <演化目录>) --output-dir <新目录>",
	);
const 数据 = loadData(resolve(values.input));
if (数据.冻结.initial_mode !== "free")
	throw Error("仅自由模式允许整体置换 A 区");
const 目录 = resolve(values["output-dir"]);
mkdirSync(目录, { recursive: true });
const 演化目录 = values.run;
const 来源 = 演化目录
	? join(演化目录, "champion", "solution.json")
	: values.solution;
if (!来源) throw Error("未指定解文件");
const 代表 = 整理(数据, 来源, join(目录, "solution.json"));
writeFileSync(join(目录, "layout.json"), JSON.stringify(代表, null, 2));
console.log(
	`单字母同名匹配 ${代表.匹配前} → ${代表.匹配后}，可达上限 ${代表.上限}，复算一致。`,
);
if (演化目录) {
	const 池: { frontier: { id: string }[] } = JSON.parse(
		readFileSync(join(演化目录, "solutions", "pool.json"), "utf8"),
	);
	const 前沿目录 = join(目录, "frontier");
	mkdirSync(前沿目录, { recursive: true });
	const 前沿 = 池.frontier.map(({ id }) => {
		if (!/^sol_\d+$/.test(id)) throw Error(`未知解编号：${id}`);
		const 文件 = `${id}.json`;
		return {
			id,
			...整理(数据, join(演化目录, "solutions", 文件), join(前沿目录, 文件)),
		};
	});
	writeFileSync(join(目录, "frontier.json"), JSON.stringify(前沿, null, 2));
	console.log(`已整理并核验 ${前沿.length} 个前沿解。`);
}
