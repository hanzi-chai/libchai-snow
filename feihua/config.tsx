import { useEffect, useState } from "react";
import type { 配置数据 } from "../common/glyph-config";
import { 字形图, 搜索 } from "../common/ui";
import { use飞花, 根号 } from "./components/model";
export default function 配置页() {
	const [词, 查询] = useState("");
	const [分区, 设置] = useState<配置数据>([]);
	const [消息, 提示] = useState("正在生成字形对照…");
	const {
		数据: { 配色 },
	} = use飞花();
	useEffect(() => {
		fetch("/api/feihua/config")
			.then(async (r) => {
				if (!r.ok) throw Error(await r.text());
				设置(await r.json());
				提示("没有匹配结果");
			})
			.catch((e) => 提示(String(e)));
	}, []);
	const q = 根号(词.trim().toLowerCase());
	const 区 = 分区
		.map((x) => ({
			...x,
			条目: x.条目.filter((t) =>
				[
					x.标题,
					t.标题,
					t.说明,
					...(t.对照?.flatMap((v) => [v.标题, ...v.图.map((g) => g.结构)]) ??
						[]),
				]
					.join(" ")
					.toLowerCase()
					.includes(q),
			),
		}))
		.filter((x) => x.条目.length);
	return (
		<div id="data-panel">
			<div className="行">
				<搜索 值={词} 改={查询} 提示="搜索汉字、字形 ID 或规则" />
				{区.map((x) => (
					<a key={x.字段} href={`#${x.字段}`}>
						{x.标题}
					</a>
				))}
			</div>
			{!区.length && 消息}
			{区.map((x) => (
				<section key={x.字段} id={x.字段}>
					<h2>
						{x.标题} <code>data.{x.字段}</code>
					</h2>
					<p className="note">{x.说明}</p>
					<div className="entries">
						{x.条目.map((t) => (
							<article key={t.标题}>
								<h3>{t.标题}</h3>
								<p>{t.说明}</p>
								<div className={t.对照?.length === 1 ? "" : "entries"}>
									{t.对照?.map((v) => (
										<div key={v.标题}>
											{v.标题 !== t.标题 && <h4>{v.标题}</h4>}
											<div className="compare">
												{v.图.map((g) => (
													<figure key={g.阶段}>
														<figcaption>{g.阶段}</figcaption>
														{g.路径 ? (
															<>
																<字形图
																	路径={g.路径}
																	大小={86}
																	分色={g.路径.map(
																		(_, i) =>
																			配色[(g.色序[i] ?? 0) % 配色.length],
																	)}
																/>
																<code>{g.结构}</code>
																<small>笔顺 {g.笔顺}</small>
															</>
														) : (
															"共享字库无此字形"
														)}
													</figure>
												))}
											</div>
										</div>
									))}
								</div>
							</article>
						))}
					</div>
				</section>
			))}
		</div>
	);
}
