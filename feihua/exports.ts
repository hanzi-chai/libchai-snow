import type { 前沿选择 } from "./frontier-api";

export type 后处理请求 =
	| { 前沿: 前沿选择; 解?: never; 名称?: never }
	| { 解?: unknown; 名称?: string; 前沿?: never };

export async function 请求后处理(版本: string, 请求: 后处理请求) {
	const r = await fetch("/api/feihua/postprocess", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ 版本, ...请求 }),
	});
	if (!r.ok) throw Error(await r.text());
}

export const 导出文件 = {
	"config.yaml": "方案配置",
	"code.txt": "码表",
	"short-code.txt": "简码",
	"splits.json": "拆分",
	"分析.json": "指标 JSON",
	"feihua-beta.json": "小鱼数据",
	"root-chart.svg": "字根图 SVG",
	"root-chart.png": "字根图 PNG",
	"root-chart.pdf": "字根图 PDF",
	"component-splits.pdf": "拆分 PDF",
	"report.json": "报告数据",
	"report.html": "离线报告",
};
