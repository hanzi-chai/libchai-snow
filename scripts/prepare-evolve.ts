import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as 飞花 from "../feihua/score.ts";
import * as 清韵 from "../qingyun/score.ts";
import * as 二拼 from "../snow2/score.ts";
import * as 四拼 from "../snow4/score.ts";

const 方案表 = new Map([
	["feihua", { 标题: "冰雪飞花", 加载: 飞花.loadData }],
	["snow2", { 标题: "冰雪二拼", 加载: 二拼.loadData }],
	["qingyun", { 标题: "冰雪清韵", 加载: 清韵.loadData }],
	["snow4", { 标题: "冰雪四拼手机键位", 加载: 四拼.loadData }],
]);

const [名称, 数据目录, 目标目录] = process.argv.slice(2);
const 方案 = 方案表.get(名称);
if (!方案 || !数据目录 || process.argv.length > 5) {
	console.error(
		"用法：bun scripts/prepare-evolve.ts <feihua|snow2|qingyun|snow4> <含 input.json 的目录> [框架问题目录]",
	);
	process.exit(2);
}

const 根目录 = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const 源 = join(根目录, 名称);
const 目标 = resolve(目标目录 ?? join(根目录, "output/evolve", 名称));
const 输入目录 = resolve(数据目录);
方案.加载(输入目录);
const 输入 = readFileSync(join(输入目录, "input.json"));
mkdirSync(join(目标, "data"), { recursive: true });
writeFileSync(join(目标, "data/input.json"), 输入);
for (const 文件 of ["score.ts", "PROBLEM.md"]) {
	copyFileSync(join(源, 文件), join(目标, 文件));
}

const 问题配置 = {
	problem: {
		name: 名称,
		title: 方案.标题,
		description: "按问题说明优化键位布局，以独立评分器重算目标。",
		candidateFilename: "solver.rs",
		contextFiles: ["PROBLEM.md"],
		immutablePaths: [
			"PROBLEM.md",
			"problem.json",
			"score.ts",
			"data/input.json",
		],
		extraRules: [
			"使用单核、纯标准库的单文件 Rust 求解器，按框架 CLI 协议读取数据、接受热启动、写出解。",
			"遵守外部墙钟时限与 PROBLEM.md 的硬约束，最终解以独立评分为准。",
		],
	},
	objective: {
		metric: "mean_objective",
		direction: "minimize",
		displayMetrics: [
			{ metric: "mean_objective", label: "平均目标值", fmt: ".6f" },
		],
	},
	scorer: "score.ts",
	verifier: { artifactFilename: "best_solution.json" },
	policy: {
		forbiddenPatterns: ["std::thread", "thread::spawn", "thread::scope"],
		commentPrefix: "//",
	},
};
writeFileSync(
	join(目标, "problem.json"),
	`${JSON.stringify(问题配置, null, 2)}\n`,
);
console.log(目标);
