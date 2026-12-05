import { copyFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadData as 加载飞花 } from "../feihua/score.ts";
import { loadData as 加载清韵 } from "../qingyun/score.ts";
import { loadData as 加载二拼 } from "../snow2/score.ts";
import { loadData as 加载四拼 } from "../snow4/score.ts";

const 加载器 = new Map<string, (目录: string) => void>([
	["feihua", 加载飞花],
	["snow2", 加载二拼],
	["qingyun", 加载清韵],
	["snow4", 加载四拼],
]);

const [名称, 数据目录, 目标目录] = process.argv.slice(2);
const 加载 = 加载器.get(名称);
if (!加载 || !数据目录 || process.argv.length > 5) {
	console.error(
		"用法：bun scripts/prepare-evolve.ts <feihua|snow2|qingyun|snow4> <含 input.json 的目录> [框架问题目录]",
	);
	process.exit(2);
}

const 根目录 = fileURLToPath(new URL("..", import.meta.url));
const 源 = join(根目录, 名称);
const 目标 = resolve(目标目录 ?? join(根目录, "output/evolve", 名称));
const 输入目录 = resolve(数据目录);
加载(输入目录);
mkdirSync(join(目标, "data"), { recursive: true });
for (const 文件 of ["score.ts", "PROBLEM.md"]) {
	copyFileSync(join(源, 文件), join(目标, 文件));
}
copyFileSync(join(输入目录, "input.json"), join(目标, "data/input.json"));
console.log(目标);
