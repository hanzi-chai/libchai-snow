import { useState } from "react";
import { use飞花, 根 } from "../components/model";
import { 搜索, 筛选 } from "../components/ui";

const 名 = ["1 声母", "2 首根", "3 次根", "4 第三根"];
export default function 统计页() {
	const { 数据, 索引 } = use飞花();
	const [词, 查询] = useState("");
	const [范围, 设] = useState("");
	const [域, 选] = useState("");
	const [位置, 改] = useState([1]);
	const [页, 翻页] = useState(1);
	const 检索 = 索引.搜索(词);
	const { 命中 } = 检索;
	const 表 = (范围 ? 数据.初始拆分表.slice(0, 620) : 数据.初始拆分表).filter(
		(x) => 位置.includes(1) || !域 || 域 === x.首根键域,
	);
	const 组 = new Map<
		string,
		{ 键: string; 组合: string[]; 条目: number; 字: Map<string, string> }
	>();
	for (const x of 表) {
		const 组合 = 位置.map((i) => (i === 0 ? x.声母 : (x.形码[i - 1] ?? "")));
		const 键 = 组合.join("/");
		const g = 组.get(键) ?? { 键, 组合, 条目: 0, 字: new Map() };
		g.条目++;
		g.字.set(x.字, x.字形);
		组.set(键, g);
	}
	const 项 = [...组.values()]
		.filter(
			(g) =>
				检索.空 ||
				[...g.字.values()].some(命中) ||
				g.组合.some((v, i) =>
					位置[i] === 0
						? 检索.文本(v === "0" ? "零声母" : v)
						: v
							? 命中(v)
							: 检索.文本("空"),
				),
		)
		.sort((a, b) => b.条目 - a.条目);
	const 末 = Math.max(1, Math.ceil(项.length / 100));
	return (
		<>
			<div className="行">
				<搜索
					条件={检索}
					改={(v) => {
						查询(v);
						翻页(1);
					}}
					附加="声母"
				/>
				<筛选
					名="范围"
					值={范围}
					改={(v) => {
						设(v);
						翻页(1);
					}}
					选项={["前 620 条"]}
				/>
				{名.map((n, i) => (
					<label key={n}>
						<input
							type="checkbox"
							checked={位置.includes(i)}
							onChange={(e) => {
								改(
									e.target.checked
										? [...位置, i].sort()
										: 位置.filter((v) => v !== i),
								);
								翻页(1);
							}}
						/>
						{n}
					</label>
				))}
				{!位置.includes(1) && (
					<筛选
						名="首根键域"
						值={域}
						改={(v) => {
							选(v);
							翻页(1);
						}}
						选项={Object.keys(数据.键域)}
					/>
				)}
			</div>
			<div className="行">
				{表.length} 条 · {项.length} 组{" "}
				<button type="button" disabled={页 === 1} onClick={() => 翻页(页 - 1)}>
					上一页
				</button>
				{页} / {末}
				<button type="button" disabled={页 >= 末} onClick={() => 翻页(页 + 1)}>
					下一页
				</button>
			</div>
			<div className="表">
				<table>
					<thead>
						<tr>
							<th>名次</th>
							{位置.map((i) => (
								<th key={i}>{名[i]}</th>
							))}
							<th>条目</th>
							<th>占比</th>
							<th>例字</th>
						</tr>
					</thead>
					<tbody>
						{项.slice((页 - 1) * 100, 页 * 100).map((g, i) => (
							<tr key={g.键}>
								<td>{(页 - 1) * 100 + i + 1}</td>
								{位置.map((p, j) => (
									<td key={p}>
										{!p ? (
											g.组合[j] === "0" ? (
												"零声母"
											) : (
												g.组合[j]
											)
										) : g.组合[j] ? (
											<根 名={g.组合[j]} />
										) : (
											"空"
										)}
									</td>
								))}
								<td>{g.条目}</td>
								<td>
									{((100 * g.条目) / 表.length).toFixed(2)}%
									<div
										className="条"
										style={
											{
												"--ratio": `${(g.条目 / 项[0].条目) * 100}%`,
											} as React.CSSProperties
										}
									/>
								</td>
								<td>
									{g.字.size > 24 ? (
										<details>
											<summary>{[...g.字.keys()].slice(0, 24)}…</summary>
											{[...g.字.keys()].slice(24)}
										</details>
									) : (
										[...g.字.keys()]
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</>
	);
}
