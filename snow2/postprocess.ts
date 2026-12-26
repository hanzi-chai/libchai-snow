import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { 准备二拼, 读取二拼字库 } from "./preprocess.ts";
import { 生成字根图 } from "./root-chart.ts";
import { 分析解, 读取数据, 读取解, 键码, 韵键 } from "./score.ts";

const { values } = parseArgs({
	options: {
		input: { type: "string", default: "output/snow2/input.json" },
		solution: { type: "string", default: "output/snow2/solution.json" },
		output: { type: "string", default: "output/snow2/current" },
	},
});
const 数据 = 读取数据(values.input);
const 决策 = 读取解(values.solution, 数据);
const 字库 = 读取二拼字库();
if (!isDeepStrictEqual(准备二拼(字库), 数据))
	throw Error(
		"展示字库与冻结输入不一致，请使用对应字库或重新运行 preprocess.ts 和 solver.ts",
	);
const { 码组, 结果 } = 分析解(数据, 决策);
const 韵母列 = 数据.finals.flatMap((组, i) =>
	组.map((韵母) => [韵母, 决策.finals[i]] as const),
);
const 布局 = {
	initials: Object.fromEntries(数据.initials),
	final_columns: Object.fromEntries(韵母列),
	tone_rows: 决策.tones,
	tone_finals: Object.fromEntries(
		韵母列.map(([韵, 列]) => [韵, 决策.tones.map((行) => 韵键[10 * 行 + 列])]),
	),
	roots: Object.fromEntries(数据.roots.map((根, i) => [根, 决策.roots[i]])),
};
const 码表 = Array.from(码组, ([码, 字组]) => [键码(码), 字组] as const).sort(
	([甲], [乙]) => (甲 < 乙 ? -1 : Number(甲 > 乙)),
);
const 字根图 = 生成字根图(数据, 决策, 字库);
mkdirSync(values.output, { recursive: true });
writeFileSync(
	join(values.output, "layout.json"),
	`${JSON.stringify(布局, null, 2)}\n`,
);
writeFileSync(
	join(values.output, "codes.tsv"),
	`${码表.flatMap(([码, 字组]) => 字组.map((字) => `${字}\t${码}`)).join("\n")}\n`,
);
writeFileSync(join(values.output, "root-chart.svg"), 字根图);
console.log(
	`输出 ${values.output}，${结果.metrics.characters} 字、${结果.metrics.character_codes} 条字码、${结果.objectives.total_collisions} 选重`,
);
