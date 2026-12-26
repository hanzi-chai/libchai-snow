import { useState } from "react";
import { 末首选择, 状态开关 } from "../components/last-first";
import { use飞花, 图, type 核查数据, 根号 } from "../components/model";
import { 拆分 } from "../components/split";
import { 列表, 搜索, 筛选 } from "../components/ui";

type 取法 = 核查数据["扩展拆分"][number];
export default function 扩展拆分页() {
	const { 数据, 索引, 保存 } = use飞花();
	const [词, 查询] = useState("");
	const [状态, 改] = useState("");
	const [类别, 选] = useState("");
	const [末首, 打开] = useState(false);
	const 正根类别 = ({ 正根: 名, 借音 }: 取法) => {
		if (!借音) return "扩展字根";
		return 索引.部件.has(Number.parseInt(名.split("-")[1], 16))
			? "成字部件"
			: "成字复合体";
	};
	const 检索 = 索引.搜索(词);
	const { 命中 } = 检索;
	const 项 = 数据.扩展拆分.filter(
		(x) =>
			(!状态 || x.禁用 === (状态 === "已禁用")) &&
			(!类别 || 类别 === 正根类别(x)) &&
			(命中(x.id) ||
				命中(x.正根.split("-")[1] ?? x.正根) ||
				检索.文本(x.借音?.拼音) ||
				检索.文本(x.正根.startsWith("成字-") ? x.正根.split("-")[2] : "")),
	);
	const 组 = new Map<number, typeof 项>();
	for (const x of 项) 组.set(x.id, [...(组.get(x.id) ?? []), x]);
	const 已启用 = 项.filter((x) => !x.禁用);
	const 末首项 = 数据.部件.flatMap((x) => x.末首 ?? []);
	return (
		<>
			<div className="行">
				<搜索 条件={检索} 改={查询} 附加="拼音" />
				<筛选 名="状态" 值={状态} 改={改} 选项={["已启用", "已禁用"]} />
				<筛选
					名="类别"
					值={类别}
					改={选}
					选项={["成字部件", "成字复合体", "扩展字根"]}
				/>
				<button className="主" type="button" onClick={() => 打开(true)}>
					末首取法 · {末首项.filter((x) => x.启用).length} / {末首项.length}
				</button>
			</div>
			<div className="行 拆分统计">
				<b>
					{组.size} 个部件 · {项.length} 种取法
				</b>
				<span>启用 {已启用.length}</span> 禁用 {项.length - 已启用.length} ·
				可用拆分 {已启用.reduce((n, x) => n + x.余拆.length, 0)} 种
			</div>
			<列表 项={[...组]} 样式="grid 扩展表">
				{([id, 各项]) => {
					const 件 = 索引.部件.get(id);
					if (!件) return null;
					return (
						<article className="card" key={id}>
							<header>
								<h2>{索引.标题(id)}</h2>
								<small>
									{各项.filter((x) => !x.禁用).length} / {各项.length} 启用
								</small>
							</header>
							{各项.map((x) => {
								const 音 = x.借音;
								const 名 = x.正根.split("-")[1] ?? x.正根;
								const 余根 = x.余拆[0].map((i) => 根号(件.候选[i].字根[0]));
								return (
									<section
										className="取法行"
										data-enabled={!x.禁用}
										key={x.标识}
									>
										<图 id={id} 组={[x.笔画]} />
										<div className="取法内容">
											<div className="取法根">
												<图 id={Number.parseInt(名, 16)} />
												<b>{索引.根标题(名)}</b>
												<small>
													{音
														? 音.拼音 +
															" → " +
															(音.声母 === "0" ? "零声母" : 音.声母)
														: "扩展字根"}
												</small>
											</div>
											<details>
												<summary>
													第{x.笔画.join("、")}笔 · 余拆 {x.余拆.length} 种
												</summary>
												{x.余拆.map((分) => (
													<拆分 key={分.join()} 件={件} 分={分} />
												))}
											</details>
											<div
												className="余根速览"
												title={余根.map(索引.根标题).join(" + ")}
											>
												余{" "}
												{余根.map((n, j) =>
													n.length === 1 ? (
														<span key={j}>{索引.根标题(n)}</span>
													) : (
														<图 key={j} id={Number.parseInt(n, 16)} />
													),
												)}
											</div>
										</div>
										<状态开关
											名={
												索引.标题(id) +
												" 取 " +
												索引.根标题(名) +
												" 第" +
												x.笔画.join("、") +
												"笔"
											}
											启用={!x.禁用}
											切换={() => 保存({ 取法: x.标识, 禁用: !x.禁用 })}
										/>
									</section>
								);
							})}
						</article>
					);
				}}
			</列表>
			{末首 && <末首选择 关闭={() => 打开(false)} />}
		</>
	);
}
