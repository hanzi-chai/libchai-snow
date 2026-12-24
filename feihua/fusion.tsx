import { useEffect, useRef, useState } from "react";
import { 列表, 搜索, 筛选 } from "../common/ui";
import { use飞花, 编号 } from "./components/model";
import type { 融合候选 } from "./preprocess";

type 取法 = 融合候选["取法"][number];
const 根号 = (x: 取法) => x.正根.split("-")[1] ?? x.正根;
const 红 = "#b13f30",
	绿 = "#36720d",
	墨 = "#173450",
	浅 = "#526d86";
function 下载(名: string, 内容: string, 类型: string) {
	const a = document.createElement("a");
	a.href = URL.createObjectURL(new Blob([内容], { type: 类型 }));
	a.download = 名;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function 合图({ 项, 类别 }: { 项: 融合候选; 类别: (x: 取法) => string }) {
	const { 索引 } = use飞花();
	const 图 = useRef<SVGSVGElement>(null);
	const id = Number.parseInt(项.id, 16);
	const 简名 = (名: string) => 索引.根标题(名).split(" · ")[0];
	const 画 = (
		号: string,
		x: number,
		y: number,
		宽: number,
		色: string,
		笔位?: number[],
	) => (
		<g
			transform={`translate(${x} ${y}) scale(${宽 / 100})`}
			fill="none"
			strokeWidth={宽 > 40 ? 4 : 5}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			{索引.路径.get(Number.parseInt(号, 16))?.map((d, i) => (
				<path key={i} d={d} stroke={笔位 && !笔位.includes(i + 1) ? 绿 : 色}>
					<title>第{i + 1}笔</title>
				</path>
			))}
		</g>
	);
	const 高 = 44 + 项.取法.length * 106 + 24;
	return (
		<article className="card">
			<svg
				ref={图}
				xmlns="http://www.w3.org/2000/svg"
				role="img"
				aria-label={
					索引.标题(id) +
					" " +
					项.取法.map((x) => `取${简名(根号(x))}`).join("、")
				}
				viewBox={`0 0 390 ${高}`}
				width="390"
				height={高}
				fontSize="14"
				fontFamily="PingFang SC, Microsoft YaHei, sans-serif"
				fill={墨}
			>
				<rect width="390" height={高} fill="white" />
				<rect width="390" height="44" fill="#f5f9ff" />
				<text x="14" y="29" fontWeight="600" fontSize="21">
					{简名(项.id)}
				</text>
				<text x="50" y="27" fill={浅} fontSize="13">
					{项.id} · {项.笔画名称.length} 画
				</text>
				<text x="146" y="27" fill={浅}>
					{项.结构}
				</text>
				{项.分部.map((i, j) => (
					<g key={j}>
						<title>
							{索引.标题(i)} · 第{项.分部笔位?.[j].join("、")}笔
						</title>
						{画(编号(i), 165 + j * 42, 8, 28, 墨)}
						{j > 0 && (
							<text x={152 + j * 42} y="27" fill={浅}>
								+
							</text>
						)}
					</g>
				))}
				<text x="375" y="28" textAnchor="end" fontWeight="600">
					{项.取法.length} 种
				</text>
				{项.取法.map((x, i) => {
					const 根 = 根号(x),
						音 = x.借音;
					const 尺寸 = Math.min(29, 245 / x.余拆.length - 2);
					return (
						<g
							key={`${x.正根}/${x.笔画.join()}`}
							transform={`translate(0 ${44 + i * 106})`}
						>
							<path d="M12 0H378" stroke="#d4e3f1" />
							{画(项.id, 12, 10, 82, 红, x.笔画)}
							{画(根, 106, 6, 30, 红)}
							<text x="144" y="28" fontSize="17" fontWeight="600" fill={红}>
								取 {简名(根)}
							</text>
							<text x="375" y="26" textAnchor="end" fontSize="13">
								{类别(x)}
								{音 && ` ${音.拼音} → ${音.声母}`}
							</text>
							<text
								x="108"
								y="54"
								fontSize={x.笔画.length > 9 ? 11 : 13}
								fill={浅}
							>
								{根} · 第{x.笔画.join("、")}笔
							</text>
							<text x="108" y="86" fill={绿}>
								余
							</text>
							{x.余拆.map((h, j) => {
								const 左 = 132 + j * (尺寸 + 2);
								return (
									<g key={h.笔画.join()}>
										<title>
											{索引.根标题(h.字根)} · 第{h.笔画.join("、")}笔
										</title>
										{h.字根.length === 1 ? (
											<text x={左 + 5} y="86" fill={绿}>
												{简名(h.字根)}
											</text>
										) : (
											画(h.字根, 左, 79 - 尺寸 / 2, 尺寸, 绿)
										)}
									</g>
								);
							})}
						</g>
					);
				})}
				<text
					x="14"
					y={高 - 9}
					fontSize={Math.min(12, 390 / (项.单元.flat().length * 2 + 5))}
					fill={浅}
				>
					单元　{项.单元.map((a) => a.join("·")).join(" / ") || "无"}
				</text>
			</svg>
			<button
				type="button"
				onClick={() => {
					if (图.current)
						下载(
							`${简名(项.id)}-${项.id}.svg`,
							图.current.outerHTML,
							"image/svg+xml",
						);
				}}
			>
				保存 SVG
			</button>
		</article>
	);
}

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
		fetch("/api/feihua/fusion", { signal: 控制.signal })
			.then(async (r) => {
				if (!r.ok) throw Error(await r.text());
				const v = await r.json();
				if (v.版本 !== 版本) throw Error("配置已更新，请刷新页面。");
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
					<span style={{ color: 红 }}>红色为正根</span> ·{" "}
					<span style={{ color: 绿 }}>绿色为余笔</span>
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
