import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router";
import { 搜索, 搜索条件, 筛选 } from "../../common/ui";
import type { 报告 } from "../index.ts";
import { 根图 } from "./root-icon";

function 建表(数据: 报告) {
	const 读音 = new Map<
		string,
		{ id: string; 笔顺: string; 行: 报告["字形"][number]["行"] }
	>();
	for (const x of 数据.字形)
		for (const v of x.行) {
			if (!x.minimal.includes(v.字)) continue;
			const k = v.字 + v.声母;
			const g = 读音.get(k) ?? { id: x.id, 笔顺: x.笔顺, 行: [] };
			g.行.push(v);
			读音.set(k, g);
		}
	const 表 = 数据.编码条目.map((项, i) => {
		const x = 读音.get(项.字 + 项.声母);
		if (!x) throw Error(`缺少字音 ${项.字}${项.声母}`);
		const 简码 = x.行[0].简码 ?? "";
		return { ...项, ...x, 简码, 长: (简码 || 项.编码).length, 频序: i + 1 };
	});
	const 全码 = new Map<string, typeof 表>();
	const 简码 = new Map<string, (typeof 表)[number]>();
	for (const v of 表) {
		全码.set(v.编码, [...(全码.get(v.编码) ?? []), v]);
		if (v.简码) 简码.set(v.简码, v);
	}
	return { 表, 全码, 简码 };
}
function 字链接(v: { id: string; 字: string }) {
	return (
		<Link key={v.id} to={`?view=characters&id=${v.id}`}>
			{v.字}
		</Link>
	);
}
const 数 = (n: number) =>
	n.toLocaleString("zh-CN", { maximumFractionDigits: 3 });
const 增减 = (v: number) =>
	v.toLocaleString("zh-CN", {
		signDisplay: "exceptZero",
		maximumFractionDigits: 6,
	});
const 初始 = { 词: "", 前: "", 低: "", 长: "", 因: "", 页: 1 };
export function 编码表({ 数据 }: { 数据: 报告 }) {
	const { 表, 全码, 简码 } = useMemo(() => 建表(数据), [数据]);
	const { λ, ρ } = 数据.指标;
	const [条件, 改] = useState(初始);
	const [展开, 开] = useState(0);
	const { 词, 前, 低, 长, 因, 页 } = 条件;
	const 检索 = 搜索条件(词);
	const 列 = 表.filter(
		(x) =>
			(!前 || x.频序 <= Number(前)) &&
			x.频数 >= Number(低) &&
			(!长 || (长 === "超过两码" ? x.长 > 2 : x.长 === Number(长))) &&
			(!因 || x.对照.some((v) => v.原因 === 因)) &&
			(检索.字形(x.id, x.笔顺, x.字) ||
				(检索.关键词 &&
					(x.编码.startsWith(检索.关键词) ||
						x.行.some((v) => v.拼音 === 检索.关键词)))),
	);
	const 页数 = Math.max(1, Math.ceil(列.length / 100));
	const 设 = (k: keyof typeof 初始) => (v: string) =>
		改({ ...条件, [k]: v, 页: 1 });
	return (
		<>
			<div className="行" id="entry-controls">
				<搜索 条件={检索} 改={设("词")} 附加="拼音或编码" />
				<label>
					频序前{" "}
					<input
						type="number"
						min="1"
						value={前}
						placeholder="全部"
						onChange={(e) => 设("前")(e.target.value)}
					/>
				</label>
				<label>
					频数 ≥{" "}
					<input
						type="number"
						min="0"
						value={低}
						onChange={(e) => 设("低")(e.target.value)}
					/>
				</label>
				<筛选
					名="码长"
					值={长}
					改={设("长")}
					选项={["1", "2", "3", "4", "超过两码"]}
				/>
				<筛选
					名="原因"
					值={因}
					改={设("因")}
					选项={[
						"全码占位",
						"数字二码",
						"两码全码",
						"码长",
						...(λ ? ["选重", "二简门槛"] : []),
						"零频",
						"并列择优",
					]}
				/>
				<button
					type="button"
					onClick={() => 改({ ...初始, 前: "620", 长: "超过两码" })}
				>
					前 620 条中超过两码
				</button>
				<button type="button" onClick={() => 改(初始)}>
					重置
				</button>
			</div>
			<div className="行">
				{列.length} 条{" "}
				<button
					type="button"
					disabled={页 === 1}
					onClick={() => 改({ ...条件, 页: 页 - 1 })}
				>
					上一页
				</button>
				{页} / {页数}
				<button
					type="button"
					disabled={页 >= 页数}
					onClick={() => 改({ ...条件, 页: 页 + 1 })}
				>
					下一页
				</button>
			</div>
			<div className="entry-list">
				<table className="报告表">
					<thead>
						<tr>
							{[
								"频序",
								"字",
								"频数",
								"元素序列",
								"全码",
								"简码",
								"码长",
								"未获更短码的原因",
							].map((v) => (
								<th key={v}>{v}</th>
							))}
						</tr>
					</thead>
					<tbody>
						{列.slice((页 - 1) * 100, 页 * 100).map((x) => (
							<Fragment key={x.频序}>
								<tr>
									<td>{x.频序}</td>
									<td title={x.行.map((v) => v.拼音).join("、")}>
										{字链接(x)}
									</td>
									<td>{数(x.频数)}</td>
									<td>
										<div className="seq">
											{x.行[0].元素.map((e, 码位) => (
												<span
													key={码位 + 1}
													title={`${e.label} · ${e.name} → ${e.key}`}
													data-role={e.colorRole}
												>
													{e.colorRole === "initial" ? (
														e.name
													) : (
														<根图 数据={数据} 名={e.name} />
													)}
												</span>
											))}
										</div>
									</td>
									<td>
										<code>{x.编码}</code>
									</td>
									<td>
										<code>{x.简码 || "—"}</code>
									</td>
									<td>{x.长}</td>
									<td>
										{x.对照.length ? (
											<button
												type="button"
												className="why"
												aria-expanded={展开 === x.频序}
												onClick={() => 开(展开 === x.频序 ? 0 : x.频序)}
											>
												{x.对照.map((v, i) => {
													const 码 = x.编码.slice(0, i + 1);
													return (
														<span key={码}>
															<code>{码}</code>
															{简码.get(码)?.字 ??
																全码
																	.get(码)
																	?.map((t) => t.字)
																	.join("、")}{" "}
															<small>{v.原因}</small>
														</span>
													);
												})}
											</button>
										) : (
											"已获一简"
										)}
									</td>
								</tr>
								{展开 === x.频序 && (
									<tr>
										<td colSpan={8}>
											<div className="why-detail">
												{x.对照.map((v, i) => {
													const 码 = x.编码.slice(0, i + 1),
														主 = 简码.get(码);
													return (
														<section key={码}>
															<b>
																{i + 1} 码 · {码}
															</b>{" "}
															{主 ? (
																<>
																	{字链接(主)} 的简码（频数 {数(主.频数)}）
																</>
															) : 全码.has(码) ? (
																<>{全码.get(码)?.map(字链接)} 的全码</>
															) : (
																"空位"
															)}
															{v.增键 !== undefined ? (
																<>
																	<p>
																		若给「{x.字}」，每万字均衡键数{" "}
																		{增减(v.增键)}，单字实际指数选重率{" "}
																		{增减(v.增重)} bp。
																		{v.原因 === "并列择优" &&
																			(λ
																				? "加权目标相同，按并列规则取舍。"
																				: "均衡码长相同，按并列规则取舍。")}
																	</p>
																	<div className="moves">
																		{v.变动.map((t) => (
																			<span key={t}>{t}</span>
																		))}
																	</div>
																</>
															) : (
																<p>
																	{v.原因 === "零频"
																		? "本首键频数为零，不能出简。"
																		: v.原因 === "数字二码"
																			? "数字二到十必须保留两码，不能改用一简或让出二简。"
																			: v.原因 === "两码全码"
																				? "全码为两键的条目保留全码，不能分配一级简码。"
																				: v.原因 === "二简门槛"
																					? `本条频数乘以 ρ（${ρ}）仍低于纯码长分配中此二简的占位频数。`
																					: "全码始终保留，不能分配同码简码。"}
																</p>
															)}
														</section>
													);
												})}
											</div>
										</td>
									</tr>
								)}
							</Fragment>
						))}
					</tbody>
				</table>
			</div>
		</>
	);
}
