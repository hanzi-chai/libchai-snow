import { useState } from "react";
import { use飞花, 图, 根, 编号 } from "../components/model";
import { 列表, 搜索, 筛选 } from "../components/ui";
export default function 复合体页() {
	const { 数据, 索引 } = use飞花();
	const [词, 查询] = useState("");
	const [位置, 改] = useState("");
	const [余拆, 选] = useState("");
	const 检索 = 索引.搜索(词);
	const { 命中 } = 检索;
	const 项 = 数据.复合体.filter(
		(x) =>
			(!位置 || 位置 === x.正根位置) &&
			(!余拆 || 余拆 === x.余部拆分) &&
			(命中(x.id) ||
				命中(x.正部) ||
				x.余部.some(命中) ||
				命中("部件" in x.正根 ? x.正根.部件 : x.正根.字根) ||
				x.余根.some((r) => 命中(r.部件))),
	);
	if (!检索.空) 项.sort((a, b) => Number(命中(b.id)) - Number(命中(a.id)));
	return (
		<>
			<div className="行">
				<搜索 条件={检索} 改={查询} />
				<筛选
					名="正根位置"
					值={位置}
					改={改}
					选项={[...new Set(数据.复合体.map((x) => x.正根位置))]}
				/>
				<筛选
					名="余部拆分"
					值={余拆}
					改={选}
					选项={[...new Set(数据.复合体.map((x) => x.余部拆分))]}
				/>
				{项.length} 个复合体
			</div>
			<列表 项={项}>
				{(x) => (
					<article key={x.id} className="card card-body">
						<div className="行">
							<图 id={x.id} 大 正部={x.正部笔画} />
							<h2>{索引.标题(x.id)}</h2>
							{x.正根位置} · {x.余部拆分}
						</div>
						<div className="行">
							正 <根 名={编号(x.正部)} /> →{" "}
							{"字根" in x.正根 ? (
								<根 名={x.正根.字根} />
							) : (
								`${编号(x.正根.部件)} 首根`
							)}
						</div>
						<div className="行">
							余{" "}
							{x.余部.map((i) => (
								<根 名={编号(i)} key={i} />
							))}{" "}
							→{" "}
							{x.余根
								.map(
									(r) => `${编号(r.部件)} ${r.数量 === 2 ? "前两根" : "首根"}`,
								)
								.join("、")}
						</div>
					</article>
				)}
			</列表>
		</>
	);
}
