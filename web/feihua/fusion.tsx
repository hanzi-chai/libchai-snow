import { useEffect, useState } from "react";
import { 下载, type 取法, 合图, 根号 } from "../components/fusion-chart";
import { use飞花, 编号, 请求 } from "../components/model";
import { 列表, 搜索, 筛选 } from "../components/ui";
import type { 融合候选 } from "./index.ts";
export default function 融合页() {
	const { 数据, 索引 } = use飞花();
	const 版本 = 数据.归并编辑.版本;
	const [结果, 设置] = useState<融合候选[]>(),
		[错误, 报错] = useState("");
	const [词, 查询] = useState(""),
		[类型, 选] = useState(""),
		[余数, 选余] = useState(""),
		[多种, 改] = useState(false);
	useEffect(() => {
		const 控制 = new AbortController();
		设置(undefined);
		报错("");
		请求<{ 版本: string; 候选: 融合候选[] }>("fusion", undefined, 控制.signal)
			.then((v) => {
				if (v?.版本 !== 版本) throw Error("配置已更新，请刷新页面。");
				if (!控制.signal.aborted) 设置(v.候选);
			})
			.catch((e) => {
				if (!控制.signal.aborted) 报错(String(e));
			});
		return () => 控制.abort();
	}, [版本]);
	if (!结果)
		return (
			<p className="card card-body" role="status">
				{错误 || "正在按当前分部和单元筛选融合候选…"}
			</p>
		);
	const 键域 = new Map(数据.字根.map((根) => [根.名称, 根.落键]));
	const 类别 = (x: 取法) =>
		x.借音
			? 索引.部件.has(Number.parseInt(根号(x), 16))
				? "部件借音"
				: "复合体借音"
			: `${键域.get(`字形-${x.正根}`)}根`;
	const 检索 = 索引.搜索(词);
	const { 命中 } = 检索;
	const 项 = 结果.flatMap((c) => {
		const 整字 = 命中(c.id);
		const 取法 = c.取法.filter(
			(x) =>
				(!类型 || 类别(x) === 类型) &&
				(!余数 ||
					余数 === (["", "一个", "两个"][x.余拆.length] ?? "三个及以上")) &&
				(整字 ||
					命中(根号(x)) ||
					检索.文本(x.借音?.拼音) ||
					x.余拆.some((h) => 命中(h.字根))),
		);
		return 取法.length >= (多种 ? 2 : 1) ? [{ ...c, 取法 }] : [];
	});
	function 导出() {
		const 行 = [
			[
				"字",
				"字形 ID",
				"笔画数",
				"原结构",
				"原分部",
				"原分部笔位",
				"单元笔位",
				"正根",
				"正根 ID",
				"正根类型",
				"拼音",
				"声母或根 ID",
				"正根笔位",
				"必选根余拆",
				"余根 ID",
				"余根笔位",
			],
			...项.flatMap((c) =>
				c.取法.map((x) => [
					索引.根标题(c.id).split(" · ")[0],
					c.id,
					c.笔画名称.length,
					c.结构,
					c.分部.map(编号).join(" "),
					c.分部笔位?.map((s) => s.join(" ")).join(" / "),
					c.单元.map((s) => s.join(" ")).join(" / "),
					索引.根标题(根号(x)).split(" · ")[0],
					根号(x),
					类别(x),
					x.借音?.拼音 ?? "",
					x.借音?.声母 ?? 根号(x),
					x.笔画.join(" "),
					x.余拆.map((h) => 索引.根标题(h.字根).split(" · ")[0]).join(" + "),
					x.余拆.map((h) => h.字根).join(" "),
					x.余拆.map((h) => h.笔画.join(" ")).join(" / "),
				]),
			),
		];
		下载(
			"融合扩展拆分明细.csv",
			"\ufeff" +
				行
					.map((a) =>
						a.map((t) => `"${String(t).replaceAll('"', '""')}"`).join(","),
					)
					.join("\r\n"),
			"text/csv;charset=utf-8",
		);
	}
	return (
		<>
			<details className="card card-body">
				<summary>
					继承原单元，正根跨越顶层分部 ·{" "}
					<span className="融合正根">红色为正根</span> ·{" "}
					<span className="融合余笔">绿色为余笔</span>
				</summary>
				<p>
					排除第一部已经是可落在小集合外的字根的字。按融合前的分部树继承各部件单元，整字须能用核心根覆盖。正根至少从两部取笔，余拆显示只用小集合必选根时的首选结果。
				</p>
				<p>
					这里只做逐字预筛，尚未检查同时融合的拆分冲突，也不会改变方案。按笔画数、笔顺排序。
				</p>
			</details>
			<div className="行">
				<搜索 条件={检索} 改={查询} 附加="拼音" />
				<筛选
					名="正根"
					值={类型}
					改={选}
					选项={["部件借音", "复合体借音", "全集合根", "补集合根"]}
				/>
				<筛选
					名="余根"
					值={余数}
					改={选余}
					选项={["一个", "两个", "三个及以上"]}
				/>
				<label>
					<input
						type="checkbox"
						checked={多种}
						onChange={(e) => 改(e.target.checked)}
					/>
					只看多种取法
				</label>
				<button
					type="button"
					onClick={() => {
						查询("");
						选("");
						选余("");
						改(false);
					}}
				>
					重置
				</button>
				<b>
					{项.length} 字 · {项.reduce((n, c) => n + c.取法.length, 0)} 种取法
				</b>
				<button type="button" onClick={导出} disabled={!项.length}>
					导出 CSV
				</button>
			</div>
			<列表 项={项} 样式="grid 融合表">
				{(c) => <合图 项={c} 类别={类别} key={c.id} />}
			</列表>
		</>
	);
}
