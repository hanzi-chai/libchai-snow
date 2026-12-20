import { useState } from "react";
import { 列表, 搜索, 筛选 } from "../common/ui";
import { 拆分 } from "./components";
import { use飞花, 图, 根 } from "./components/model";
export default function 扩展拆分页() {
	const { 数据, 索引, 忙, 保存 } = use飞花();
	const [词, 查询] = useState("");
	const [状态, 改] = useState("");
	const [类别, 选] = useState("");
	const 项 = 数据.扩展拆分.filter(
		(x) =>
			(!状态 || x.禁用 === (状态 === "已禁用")) &&
			(!类别 || 类别 === (数据.正根读音[x.正根] ? "成字部件" : "扩展字根")) &&
			(索引.标题(x.id).includes(词) ||
				x.正根.includes(词) ||
				索引.匹配(词)(x.正根.split("-")[1] ?? x.正根)),
	);
	const 组 = new Map<number, typeof 项>();
	for (const x of 项) 组.set(x.id, [...(组.get(x.id) ?? []), x]);
	return (
		<>
			<div className="行">
				<搜索 值={词} 改={查询} 提示="搜索部件、正根或字形 ID" />
				<筛选 名="状态" 值={状态} 改={改} 选项={["已启用", "已禁用"]} />
				<筛选 名="类别" 值={类别} 改={选} 选项={["成字部件", "扩展字根"]} />
				{组.size} 个部件 · {项.length} 种取法 · 禁用{" "}
				{项.filter((x) => x.禁用).length} 种 · 可用拆分{" "}
				{项.reduce((n, x) => n + (x.禁用 ? 0 : x.余拆.length), 0)} 种
			</div>
			<列表 项={[...组]}>
				{([id, 各项]) => (
					<article className="card" key={id}>
						<h2 className="card-head">{索引.标题(id)}</h2>
						{各项.map((x) => {
							const 音 = 数据.正根读音[x.正根];
							const 件 = 索引.部件.get(id);
							return (
								<section className="card-body" key={x.标识}>
									<div className="行">
										<图 id={id} 大 组={[x.笔画]} />
										正根 <根 名={x.正根.split("-")[1] ?? x.正根} />
										{音 && `${音.拼音} → ${音.键}`}
										<button
											type="button"
											disabled={忙}
											onClick={() => 保存({ 取法: x.标识, 禁用: !x.禁用 })}
										>
											{x.禁用 ? "启用" : "禁用"}
										</button>
									</div>
									<small>
										第{x.笔画.join("、")}笔 · 余根 {x.余拆.length} 种
									</small>
									{件 &&
										x.余拆.map((分) => (
											<拆分 key={分.join()} 件={件} 分={分} />
										))}
								</section>
							);
						})}
					</article>
				)}
			</列表>
		</>
	);
}
