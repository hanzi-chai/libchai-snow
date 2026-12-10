import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { 格式化字形ID, 生成笔画路径 } from "hanzi-chai";
import { 定位笔画, 确保存在, type 笔画节点 } from "../scripts/glyphs.ts";
import { 准备二拼, 读取二拼字库 } from "./preprocess.ts";
import { 生成字根图 } from "./root-chart.ts";
import {
	分析解,
	取字根,
	type 字形,
	读取数据,
	读取解,
	键码,
	韵键,
} from "./score.ts";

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
const { 拆分, 码组, 字表, 结果 } = 分析解(数据, 决策);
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
const 部件 = 数据.components.map(({ id, strokes, candidates }, i) => {
	let 起 = 0;
	const split = 拆分[i].map((根) => {
		const 长 = candidates[起].indexOf(根) + 1;
		const start = 起 + 1;
		起 += 长;
		return { root: 数据.roots[根], start, end: 起 };
	});
	return { id, strokes, split };
});
function 部件节点(节点: 笔画节点): 笔画节点[] {
	return 节点.子项.length ? 节点.子项.flatMap(部件节点) : [节点];
}

function 拆分图解(冻结: 字形, 字根索引: number[]) {
	const 形 = 确保存在(
		字库.获取字形(Number.parseInt(冻结.id, 16)),
		`缺少图解字形 ${冻结.id}`,
	);
	const 树 = 定位笔画(形);
	const 分部 = (
		冻结.operator === "⿰" || 冻结.operator === "⿲" ? 树.子项 : [树]
	).map(部件节点);
	const 出现: { root: string; strokes: number[] }[][] = [];
	const 取根输入 = {
		...冻结,
		parts: 冻结.parts.map((组, i) =>
			组.map((件, j) => {
				const { id, split } = 部件[件];
				const 节点 = 分部[i][j];
				if (格式化字形ID(节点.形.id) !== id)
					throw Error(`图解部件与冻结分部不一致 ${冻结.id}`);
				return (
					出现.push(
						split.map(({ root, start, end }) => ({
							root,
							strokes: 节点.笔画.slice(start - 1, end).filter((笔) => 笔 >= 0),
						})),
					) - 1
				);
			}),
		),
	};
	const 根 = 取字根(取根输入, 出现);
	if (
		根.length !== 字根索引.length ||
		根.some(({ root }, i) => root !== 数据.roots[字根索引[i]])
	)
		throw Error(`图解取根与评分不一致 ${冻结.id}`);
	return {
		paths: 生成笔画路径(形.图形盒子.获取笔画列表()),
		root_strokes: 根.map(({ strokes }) => strokes),
	};
}

const 字 = 数据.chars.map(({ text, readings, glyphs }, i) => ({
	text,
	glyphs: 字表[i].map(({ id, roots, codes }, g) => ({
		id,
		operator: glyphs[g].operator,
		parts: glyphs[g].parts.map((组) => 组.map((件) => 部件[件].id)),
		roots: roots.map((根) => 数据.roots[根]),
		...拆分图解(glyphs[g], roots),
		readings: codes.map((码, r) => ({
			pinyin: readings[r][3],
			code: 键码(码),
			choices: 码组.get(码)?.length,
		})),
	})),
}));
const 码表 = Array.from(码组, ([码, 字组]) => [键码(码), 字组] as const).sort(
	([甲], [乙]) => (甲 < 乙 ? -1 : Number(甲 > 乙)),
);
const 重码 = 码表
	.filter(([, 字组]) => 字组.length > 1)
	.map(([code, chars]) => ({ code, chars }));
const 报告 = {
	metrics: { ...结果.objectives, ...结果.metrics },
	chars: 字,
	components: 部件,
	collisions: 重码,
};
const 报告数据 = JSON.stringify(报告).replaceAll("<", "\\u003c");
const 页面 = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>冰雪二拼拆分与码表</title>
<style>
body { margin: 2rem auto; padding: 0 1rem; max-width: 72rem; font: 1rem/1.55 system-ui, sans-serif; }
input, button { font: inherit; } label { display: inline-block; margin: 0.5rem 1rem 0.5rem 0; }
table { border-collapse: collapse; width: 100%; margin-block: 1rem; text-align: left; }
th, td { border-bottom: 1px solid #ccc; padding: 0.4rem; overflow-wrap: anywhere; }
tr td:nth-child(-n+4) { white-space: nowrap; }
.drawing { display: block; width: 4.8rem; height: 4.8rem; background: #f7f8fa; border: 1px solid #e3e6eb; border-radius: 0.5rem; }
.root { display: inline-block; margin-inline-end: 0.35rem; }
.root:focus { outline: 1px solid currentColor; outline-offset: 2px; }
.drawing .muted { opacity: 0.2; }
</style>
</head>
<body>
<h1>冰雪二拼拆分与码表</h1>
<p id="metrics"></p>
<p><a href="root-chart.svg">查看字根图</a></p>
<label>查字、拼音、全码或字根 <input id="search" type="search"></label>
<label><input id="collisions" type="checkbox"> 只看重码</label>
<table>
<thead><tr><th>字</th><th>拆分图解</th><th>拼音</th><th>全码</th><th>取码字根</th><th>部件拆分</th><th>同码字数</th></tr></thead>
<tbody id="rows"></tbody>
</table>
<button id="prev" type="button">上一页</button>
<span id="page"></span>
<button id="next" type="button">下一页</button>
<script type="application/json" id="data">${报告数据}</script>
<script>
const data = JSON.parse(document.getElementById("data").textContent);
const metrics = data.metrics;
document.getElementById("metrics").textContent =
  metrics.characters + " 字 · " + metrics.total_collisions + " 选重 · " + metrics.collision_groups + " 重码组 · " + metrics.enabled_roots + " 个启用字根";
const get = (id) => document.getElementById(id);
const colors = ["#c13e32", "#527e00", "#1559d4"];
const xmlns = "http://www.w3.org/2000/svg";
function draw(glyph, text) {
  const svg = document.createElementNS(xmlns, "svg");
  svg.classList.add("drawing");
  svg.setAttribute("viewBox", "-4 -4 108 108");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", text + "的拆分图解");
  const colorIndex = new Map(glyph.root_strokes.flatMap((strokes, i) => strokes.map((stroke) => [stroke, i])));
  for (const [i, d] of glyph.paths.entries()) {
    const path = document.createElementNS(xmlns, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke-width", "3.8");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("stroke", colors[colorIndex.get(i)] ?? "#a4aab3");
    svg.append(path);
  }
  return svg;
}
const components = new Map(data.components.map((c) => [c.id, c]));
const table = data.chars.flatMap((c) => c.glyphs.flatMap((g) => {
  const split = g.parts.map((part) => part.map((id) => {
    const roots = components.get(id).split.map((r) => r.root + "[" + r.start + "–" + r.end + "]");
    return id + " " + roots.join(" ");
  }).join("，")).join(" ／ ");
  const roots = g.roots.join(" ");
  return g.readings.map((r) => ({ fields: [c.text, r.pinyin, r.code, roots, split, r.choices], glyph: g, choices: r.choices }));
}));
let page = 0;
function render() {
  const query = get("search").value.trim().toLowerCase();
  const collisionOnly = get("collisions").checked;
  const matches = table.filter(({ fields, choices }) =>
    (!collisionOnly || choices > 1) && fields.slice(0, 5).some((field) => field.toLowerCase().includes(query)));
  const pages = Math.max(1, Math.ceil(matches.length / 50));
  page = Math.min(Math.max(page, 0), pages - 1);
  get("rows").replaceChildren(...matches.slice(page * 50, (page + 1) * 50).map(({ fields, glyph }) => {
    const row = document.createElement("tr");
    row.insertCell().textContent = fields[0];
    const drawing = draw(glyph, fields[0]);
    row.insertCell().append(drawing);
    row.insertCell().textContent = fields[1];
    row.insertCell().textContent = fields[2];
    const roots = row.insertCell();
    glyph.roots.forEach((root, i) => {
      const tag = document.createElement("span");
      tag.className = "root";
      tag.tabIndex = 0;
      tag.style.color = colors[i];
      tag.textContent = (i + 1) + " " + root;
      const highlight = (active) => [...drawing.children].forEach((path, j) => {
        path.classList.toggle("muted", active && !glyph.root_strokes[i].includes(j));
      });
      tag.addEventListener("pointerenter", () => highlight(true));
      tag.addEventListener("pointerleave", () => highlight(false));
      tag.addEventListener("focus", () => highlight(true));
      tag.addEventListener("blur", () => highlight(false));
      roots.append(tag);
    });
    row.insertCell().textContent = fields[4];
    row.insertCell().textContent = fields[5];
    return row;
  }));
  get("page").textContent = (page + 1) + " / " + pages + " 页，共 " + matches.length + " 条";
  get("prev").disabled = page === 0;
  get("next").disabled = page + 1 >= pages;
}
get("search").addEventListener("input", () => { page = 0; render(); });
get("collisions").addEventListener("change", () => { page = 0; render(); });
get("prev").addEventListener("click", () => { page--; render(); });
get("next").addEventListener("click", () => { page++; render(); });
render();
</script>
</body>
</html>
`;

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
writeFileSync(join(values.output, "report.json"), `${JSON.stringify(报告)}\n`);
writeFileSync(join(values.output, "report.html"), 页面);
writeFileSync(join(values.output, "root-chart.svg"), 字根图);
console.log(
	`输出 ${values.output}，${结果.metrics.characters} 字、${结果.metrics.character_codes} 条字码、${结果.objectives.total_collisions} 选重`,
);
