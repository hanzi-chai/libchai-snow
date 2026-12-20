import { useState } from "react";
import { 搜索, 筛选 } from "../common/ui";
import { use飞花, 根, 根号, 编号 } from "./components/model";
export default function 跳取页() {
	const { 数据, 索引 } = use飞花();
	const [词, 查询] = useState("");
	const [类别, 选] = useState("");
	const q = 根号(词.trim().toLowerCase());
	const { 必在小集合, 字数 } = 数据.跳取基线;
	return (
		<>
			<div className="行">
				<搜索 值={词} 改={查询} 提示="搜索字形 ID、字根或例字" />
				<筛选
					名="类别"
					值={类别}
					改={选}
					选项={[
						...new Set(
							Object.values(数据.跳取)
								.flat()
								.map((x) => x.类别),
						),
					]}
				/>
			</div>
			<p>
				基线只用 {必在小集合}{" "}
				个必在小集合的根。保持分部不变，试算整取复合余部的第一部可减少多少字的跳取。性价比为减少字数除以正根字数。
			</p>
			<div className="双栏">
				{(["跳取左右", "跳取其他"] as const).map((k) => {
					const 项 = 数据.跳取[k].filter(
						(x) =>
							(!类别 || 类别 === x.类别) &&
							(!q ||
								x.字根.includes(q) ||
								x.同形.some((i) => 索引.标题(i).includes(q)) ||
								x.例字.some((v) => v.字 === q || 编号(v.字形).includes(q))),
					);
					return (
						<section key={k} className="表">
							<h2 className="行">
								{k}{" "}
								<small>
									基线 {字数[k]} 字 · {项.length} 个候选
								</small>
							</h2>
							<table>
								<thead>
									<tr>
										{["字根", "类别", "减少", "正根", "性价比", "例字"].map(
											(t) => (
												<th key={t}>{t}</th>
											),
										)}
									</tr>
								</thead>
								<tbody>
									{项.map((x) => (
										<tr key={x.id}>
											<td>
												<根 名={编号(x.id)} />
											</td>
											<td>
												{x.类别}
												{!x.已收录 && "（未收录）"}
											</td>
											<td>{x.减少}</td>
											<td>{x.正根字数}</td>
											<td>{x.性价比?.toFixed(2) ?? "—"}</td>
											<td>
												{x.例字.length > 8 ? (
													<details>
														<summary>
															{x.例字.slice(0, 8).map((v) => v.字)}…
														</summary>
														{x.例字.slice(8).map((v) => v.字)}
													</details>
												) : (
													x.例字.map((v) => v.字)
												)}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</section>
					);
				})}
			</div>
		</>
	);
}
